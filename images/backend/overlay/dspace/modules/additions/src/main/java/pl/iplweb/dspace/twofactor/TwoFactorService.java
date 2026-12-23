/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.twofactor;

import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import javax.sql.DataSource;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.zxing.WriterException;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import com.google.zxing.qrcode.encoder.ByteMatrix;
import com.google.zxing.qrcode.encoder.Encoder;
import com.yubico.webauthn.AssertionRequest;
import com.yubico.webauthn.AssertionResult;
import com.yubico.webauthn.data.PublicKeyCredentialCreationOptions;
import org.apache.commons.lang3.StringUtils;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.dspace.eperson.EPerson;
import org.dspace.services.ConfigurationService;
import org.dspace.services.factory.DSpaceServicesFactory;
import pl.iplweb.dspace.twofactor.TwoFactorStore.Account;
import pl.iplweb.dspace.twofactor.TwoFactorStore.Outcome;
import pl.iplweb.dspace.twofactor.TwoFactorStore.Ticket;

/**
 * The second step of a password login (docs/two-factor.md): codes of an
 * authenticator app, security keys, recovery codes. Each user turns it on for
 * the own account; the site offers it when iplweb.two-factor.key
 * (TWO_FACTOR_KEY in .env) is set.
 */
public final class TwoFactorService {

    private static final Logger log = LogManager.getLogger(TwoFactorService.class);

    public static final String KEY_PROPERTY = "iplweb.two-factor.key";
    static final String LOGIN = "login";
    static final String CONFIRM = "confirm";
    static final String TOTP = "totp";
    static final String KEY = "key";

    private static final int MIN_KEY_LENGTH = 32;
    private static final int MAX_KEYS = 10;
    private static final int RECOVERY_CODES = 10;
    private static final int RECOVERY_BYTES = 10; // 80 bits: 16 characters of base32
    private static final int MAX_NAME = 60;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final TwoFactorService INSTANCE = new TwoFactorService();

    /** Why a step was refused; the front end has a text for each. */
    public enum Problem { INVALID, LOCKED, EXPIRED, LIMIT }

    public static class RefusedException extends Exception {
        private final Problem problem;

        public RefusedException(Problem problem) {
            super(problem.name().toLowerCase(Locale.ROOT));
            this.problem = problem;
        }

        public Problem getProblem() {
            return problem;
        }
    }

    /** A step begun: the ticket for its second half and what the browser needs for it. */
    public record Started(String ticket, String secret, String uri, List<String> qr, JsonNode publicKey) { }

    private volatile TwoFactorStore store;

    private TwoFactorService() {
    }

    public static TwoFactorService getInstance() {
        return INSTANCE;
    }

    private static ConfigurationService configuration() {
        return DSpaceServicesFactory.getInstance().getConfigurationService();
    }

    private static String key() {
        return StringUtils.trimToEmpty(configuration().getProperty(KEY_PROPERTY));
    }

    /** Is the second step offered (and asked for) on this site? */
    public boolean isEnabled() {
        String key = key();
        if (key.isEmpty()) {
            return false;
        }
        if (key.length() < MIN_KEY_LENGTH) {
            // never fall back to password-only logins because of a typing mistake
            throw new IllegalStateException("TWO_FACTOR_KEY must have at least " + MIN_KEY_LENGTH
                + " characters (openssl rand -hex 32)");
        }
        return true;
    }

    TwoFactorStore store() {
        if (store == null) {
            store = new TwoFactorStore(DSpaceServicesFactory.getInstance().getServiceManager()
                .getServiceByName("dataSource", DataSource.class));
        }
        return store;
    }

    private SecurityKeys keys() {
        return new SecurityKeys(configuration().getProperty("dspace.ui.url"), siteName(), store());
    }

    private static String siteName() {
        return StringUtils.defaultIfBlank(configuration().getProperty("dspace.name"), "DSpace");
    }

    public Account account(UUID user) throws SQLException {
        return store().account(user);
    }

    public boolean reset(UUID user) throws SQLException {
        return store().reset(user);
    }

    // ---- checking ----------------------------------------------------------

    /** Begins a check of the second step (LOGIN or CONFIRM); publicKey is null without security keys. */
    Started startCheck(UUID user, Account account, String purpose, String method) throws SQLException {
        AssertionRequest request = account.keys().isEmpty() ? null : keys().startAssertion(user);
        String ticket = saveTicket(new Ticket(user, purpose, method, request == null ? null
            : SecurityKeys.json(request)));
        return new Started(ticket, null, null, null, publicKey(request));
    }

    public Started startConfirm(UUID user) throws SQLException {
        return startCheck(user, account(user), CONFIRM, null);
    }

    static JsonNode publicKey(AssertionRequest request) {
        try {
            return request == null ? null : JSON.readTree(request.toCredentialsGetJson()).get("publicKey");
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The browser's part of a ticket's security key request, or null. */
    static JsonNode publicKey(Ticket ticket) {
        try {
            return ticket.data() == null ? null : publicKey(AssertionRequest.fromJson(ticket.data()));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    Ticket ticket(String ticket, String purpose) throws SQLException {
        return store().ticket(hash(ticket), purpose);
    }

    /** The second step: a code, or a security key's answer (assertion) to the ticket. */
    void check(UUID user, String code, String ticket, String purpose, String assertion)
        throws SQLException, RefusedException {
        if (StringUtils.isNotBlank(assertion)) {
            checkKey(user, ticket, purpose, assertion);
        } else {
            checkCode(user, code);
        }
    }

    public void confirm(UUID user, String code, String ticket, String assertion)
        throws SQLException, RefusedException {
        check(user, code, ticket, CONFIRM, assertion);
    }

    void checkCode(UUID user, String code) throws SQLException, RefusedException {
        String clean = StringUtils.defaultString(code).replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
        if (clean.isEmpty()) {
            throw new RefusedException(Problem.INVALID); // nothing typed: not an attempt
        }
        Outcome outcome = store().useCode(user, (sealed, lastStep) -> {
            try {
                return Totp.match(box().open(sealed, user.toString()), clean, Instant.now().getEpochSecond(), lastStep);
            } catch (GeneralSecurityException e) {
                // another TWO_FACTOR_KEY than when the app was set up: only recovery codes work
                log.error("two-factor: the app secret of {} cannot be decrypted (was TWO_FACTOR_KEY changed?)",
                          user, e);
                return -1;
            }
        }, hash(clean));
        if (outcome != Outcome.OK) {
            log.info("two-factor: code refused, eperson={}, outcome={}", user, outcome);
            throw new RefusedException(outcome == Outcome.LOCKED ? Problem.LOCKED : Problem.INVALID);
        }
    }

    private void checkKey(UUID user, String ticket, String purpose, String assertion)
        throws SQLException, RefusedException {
        Ticket saved = ticket(StringUtils.defaultString(ticket), purpose);
        if (saved == null || saved.data() == null || !saved.user().equals(user)) {
            throw new RefusedException(Problem.EXPIRED);
        }
        AssertionResult result;
        try {
            result = keys().finishAssertion(user, saved.data(), assertion);
        } catch (SecurityKeys.KeyException e) {
            log.info("two-factor: eperson={}: {}", user, e.getMessage());
            throw new RefusedException(Problem.INVALID);
        }
        if (!store().consume(hash(ticket))) {
            throw new RefusedException(Problem.EXPIRED); // the same answer sent twice
        }
        store().keyUsed(result.getCredential().getCredentialId().getBase64Url(), result.getSignatureCount());
    }

    boolean consume(String ticket) throws SQLException {
        return store().consume(hash(ticket));
    }

    // ---- setting up --------------------------------------------------------

    public Started startTotp(EPerson user) throws SQLException {
        byte[] secret = Totp.newSecret(RANDOM);
        String uri = Totp.uri(siteName(), user.getEmail(), secret);
        String ticket = saveTicket(new Ticket(user.getID(), TOTP, null, box().seal(secret, user.getID().toString())));
        return new Started(ticket, Totp.base32(secret), uri, qr(uri), null);
    }

    /** Turns the app on; returns new recovery codes, or an empty list when the account has some. */
    public List<String> finishTotp(UUID user, String ticket, String code) throws SQLException, RefusedException {
        Ticket saved = own(user, ticket, TOTP);
        long step;
        try {
            step = Totp.match(box().open(saved.data(), user.toString()),
                              StringUtils.defaultString(code).replaceAll("\\s", ""),
                              Instant.now().getEpochSecond(), 0);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("two-factor: the new app secret cannot be decrypted", e);
        }
        if (step < 0) {
            throw new RefusedException(Problem.INVALID);
        }
        List<String> codes = newRecoveryCodes();
        Boolean first = store().saveTotp(user, hash(ticket), saved.data(), step, hashes(codes));
        log.info("two-factor: authenticator app turned on, eperson={}", user);
        return shown(first, codes);
    }

    public Started startKey(EPerson user) throws SQLException, RefusedException {
        if (account(user.getID()).keys().size() >= MAX_KEYS) {
            throw new RefusedException(Problem.LIMIT);
        }
        PublicKeyCredentialCreationOptions options =
            keys().startRegistration(user.getID(), user.getEmail(), user.getEmail());
        String ticket = saveTicket(new Ticket(user.getID(), KEY, null, SecurityKeys.json(options)));
        try {
            return new Started(ticket, null, null, null,
                               JSON.readTree(options.toCredentialsCreateJson()).get("publicKey"));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    public List<String> finishKey(UUID user, String ticket, String credential, String name)
        throws SQLException, RefusedException {
        Ticket saved = own(user, ticket, KEY);
        TwoFactorStore.Key key;
        try {
            key = keys().finishRegistration(user, saved.data(), credential,
                StringUtils.abbreviate(StringUtils.defaultIfBlank(StringUtils.trim(name), "–"), MAX_NAME));
        } catch (SecurityKeys.KeyException e) {
            log.info("two-factor: eperson={}: {}", user, e.getMessage());
            throw new RefusedException(Problem.INVALID);
        }
        List<String> codes = newRecoveryCodes();
        Boolean first = store().saveKey(user, hash(ticket), key, hashes(codes));
        log.info("two-factor: security key added, eperson={}", user);
        return shown(first, codes);
    }

    public void removeTotp(UUID user) throws SQLException {
        store().removeTotp(user);
        log.info("two-factor: authenticator app removed, eperson={}", user);
    }

    public boolean removeKey(UUID user, String id) throws SQLException {
        boolean removed = store().removeKey(user, id);
        log.info("two-factor: security key removed, eperson={}, found={}", user, removed);
        return removed;
    }

    public List<String> replaceRecoveryCodes(UUID user) throws SQLException {
        List<String> codes = newRecoveryCodes();
        store().replaceRecoveryCodes(user, hashes(codes));
        log.info("two-factor: new recovery codes, eperson={}", user);
        return codes;
    }

    private Ticket own(UUID user, String ticket, String purpose) throws SQLException, RefusedException {
        Ticket saved = ticket(StringUtils.defaultString(ticket), purpose);
        if (saved == null || !saved.user().equals(user)) {
            throw new RefusedException(Problem.EXPIRED);
        }
        return saved;
    }

    private static List<String> shown(Boolean first, List<String> codes) throws RefusedException {
        if (first == null) {
            throw new RefusedException(Problem.EXPIRED);
        }
        return first ? codes : List.of();
    }

    // ---- values ------------------------------------------------------------

    private static SecretBox box() {
        return new SecretBox(key());
    }

    private String saveTicket(Ticket ticket) throws SQLException {
        byte[] random = new byte[32];
        RANDOM.nextBytes(random);
        String value = Base64.getUrlEncoder().withoutPadding().encodeToString(random);
        store().saveTicket(hash(value), ticket);
        return value;
    }

    /** Tickets and recovery codes are random and long, so a plain hash is enough. */
    static String hash(String value) {
        return HexFormat.of().formatHex(SecretBox.sha256(value));
    }

    /** Ten codes like ABCD-EFGH-IJKL-MNOP. */
    static List<String> newRecoveryCodes() {
        List<String> codes = new ArrayList<>();
        for (int i = 0; i < RECOVERY_CODES; i++) {
            byte[] random = new byte[RECOVERY_BYTES];
            RANDOM.nextBytes(random);
            codes.add(Totp.base32(random).replaceAll("(.{4})(?!$)", "$1-"));
        }
        return codes;
    }

    private static List<String> hashes(List<String> codes) {
        return codes.stream().map(c -> hash(c.replace("-", ""))).toList();
    }

    /** The QR code of a text as rows of 0 and 1. */
    static List<String> qr(String text) {
        try {
            ByteMatrix matrix = Encoder.encode(text, ErrorCorrectionLevel.M).getMatrix();
            return Arrays.stream(matrix.getArray()).map(row -> {
                StringBuilder line = new StringBuilder(row.length);
                for (byte cell : row) {
                    line.append(cell == 1 ? '1' : '0');
                }
                return line.toString();
            }).toList();
        } catch (WriterException e) {
            throw new IllegalStateException("cannot make a QR code", e);
        }
    }
}
