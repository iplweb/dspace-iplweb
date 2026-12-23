/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.twofactor;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;

/**
 * The tables of the two-factor login. They are ours, not DSpace's: created
 * here when first needed (outside Flyway, so DSpace's own migrations and a
 * return to standard DSpace are unaffected) and deleted with the account
 * (foreign keys to eperson).
 * <p>
 * Every method works in its own transaction, not in the DSpace Context's: a
 * failed attempt must stay counted when the login is rolled back.
 */
public class TwoFactorStore {

    /** Wrong codes in a row before codes are refused for LOCK. */
    public static final int MAX_FAILURES = 5;
    public static final Duration LOCK = Duration.ofMinutes(15);
    public static final Duration TICKET_LIFE = Duration.ofMinutes(10);
    /** Any constant: serialises the creation of the tables between processes. */
    private static final long SCHEMA_LOCK = 7_301_998_224_117L;

    private static final String[] SCHEMA = {
        "CREATE TABLE IF NOT EXISTS iplweb_two_factor ("
            + "eperson_id uuid PRIMARY KEY REFERENCES eperson(uuid) ON DELETE CASCADE, "
            + "totp_secret text, totp_last_step bigint NOT NULL DEFAULT 0, "
            + "failures integer NOT NULL DEFAULT 0, locked_until timestamptz, "
            + "created timestamptz NOT NULL DEFAULT now())",
        "CREATE TABLE IF NOT EXISTS iplweb_two_factor_key ("
            + "credential_id text PRIMARY KEY, "
            + "eperson_id uuid NOT NULL REFERENCES iplweb_two_factor(eperson_id) ON DELETE CASCADE, "
            + "name text NOT NULL, public_key text NOT NULL, sign_count bigint NOT NULL, "
            + "created timestamptz NOT NULL DEFAULT now(), last_used timestamptz)",
        "CREATE INDEX IF NOT EXISTS iplweb_two_factor_key_eperson ON iplweb_two_factor_key(eperson_id)",
        "CREATE TABLE IF NOT EXISTS iplweb_two_factor_recovery ("
            + "eperson_id uuid NOT NULL REFERENCES iplweb_two_factor(eperson_id) ON DELETE CASCADE, "
            + "code_hash text NOT NULL, PRIMARY KEY (eperson_id, code_hash))",
        "CREATE TABLE IF NOT EXISTS iplweb_two_factor_ticket ("
            + "ticket_hash text PRIMARY KEY, "
            + "eperson_id uuid NOT NULL REFERENCES eperson(uuid) ON DELETE CASCADE, "
            + "purpose text NOT NULL, method text, data text, expires timestamptz NOT NULL)",
    };

    /** A step under way: what it is for, whose it is and what the second half needs. */
    public record Ticket(UUID user, String purpose, String method, String data) { }

    public record Key(String id, UUID user, String name, String publicKey, long signCount,
                      Instant created, Instant lastUsed) { }

    public record Account(String totpSecret, int recoveryCodes, List<Key> keys) {
        public boolean active() {
            return totpSecret != null || !keys.isEmpty();
        }
    }

    public enum Outcome { OK, INVALID, LOCKED }

    /** Finds the time step of a code for a stored secret, or -1 (see Totp.match). */
    public interface CodeMatcher {
        long match(String sealedSecret, long lastStep);
    }

    private interface Work<T> {
        T run(Connection connection) throws SQLException;
    }

    private final DataSource dataSource;
    private volatile boolean ready;

    public TwoFactorStore(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    private <T> T transaction(Work<T> work) throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            boolean autoCommit = connection.getAutoCommit();
            connection.setAutoCommit(false);
            boolean done = false;
            try {
                if (!ready) {
                    createTables(connection);
                    connection.commit();
                    ready = true;
                }
                T result = work.run(connection);
                connection.commit();
                done = true;
                return result;
            } finally {
                if (!done) {
                    connection.rollback();
                }
                connection.setAutoCommit(autoCommit);
            }
        }
    }

    private static void createTables(Connection connection) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("SELECT pg_advisory_xact_lock(" + SCHEMA_LOCK + ")");
            for (String sql : SCHEMA) {
                statement.execute(sql);
            }
        }
    }

    private static int update(Connection c, String sql, Object... args) throws SQLException {
        try (PreparedStatement s = prepare(c, sql, args)) {
            return s.executeUpdate();
        }
    }

    private static PreparedStatement prepare(Connection c, String sql, Object... args) throws SQLException {
        PreparedStatement s = c.prepareStatement(sql);
        for (int i = 0; i < args.length; i++) {
            s.setObject(i + 1, args[i] instanceof Instant instant ? Timestamp.from(instant) : args[i]);
        }
        return s;
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }

    // ---- account ---------------------------------------------------------

    public Account account(UUID user) throws SQLException {
        return transaction(c -> account(c, user));
    }

    private static Account account(Connection c, UUID user) throws SQLException {
        String secret = null;
        try (PreparedStatement s = prepare(c, "SELECT totp_secret FROM iplweb_two_factor WHERE eperson_id = ?", user);
             ResultSet rs = s.executeQuery()) {
            if (rs.next()) {
                secret = rs.getString(1);
            }
        }
        int recovery;
        try (PreparedStatement s = prepare(c,
                 "SELECT count(*) FROM iplweb_two_factor_recovery WHERE eperson_id = ?", user);
             ResultSet rs = s.executeQuery()) {
            rs.next();
            recovery = rs.getInt(1);
        }
        return new Account(secret, recovery, keys(c, "eperson_id = ? ORDER BY created", user));
    }

    private static List<Key> keys(Connection c, String where, Object... args) throws SQLException {
        List<Key> keys = new ArrayList<>();
        try (PreparedStatement s = prepare(c, "SELECT * FROM iplweb_two_factor_key WHERE " + where, args);
             ResultSet rs = s.executeQuery()) {
            while (rs.next()) {
                keys.add(new Key(rs.getString("credential_id"), rs.getObject("eperson_id", UUID.class),
                                 rs.getString("name"), rs.getString("public_key"), rs.getLong("sign_count"),
                                 instant(rs, "created"), instant(rs, "last_used")));
            }
        }
        return keys;
    }

    public List<Key> keysById(String credentialId) throws SQLException {
        return transaction(c -> keys(c, "credential_id = ?", credentialId));
    }

    /** Removes everything; true when the account had a second factor. */
    public boolean reset(UUID user) throws SQLException {
        return transaction(c -> {
            update(c, "DELETE FROM iplweb_two_factor_ticket WHERE eperson_id = ?", user);
            return update(c, "DELETE FROM iplweb_two_factor WHERE eperson_id = ?", user) > 0;
        });
    }

    // ---- changes ---------------------------------------------------------

    private static void ensureRow(Connection c, UUID user) throws SQLException {
        update(c, "INSERT INTO iplweb_two_factor (eperson_id) VALUES (?) ON CONFLICT DO NOTHING", user);
        lock(c, user);
    }

    /** Changes of one account run one after another. */
    private static void lock(Connection c, UUID user) throws SQLException {
        try (PreparedStatement s = prepare(c,
                 "SELECT 1 FROM iplweb_two_factor WHERE eperson_id = ? FOR UPDATE", user);
             ResultSet rs = s.executeQuery()) {
            rs.next();
        }
    }

    /**
     * Turns the authenticator app on. The ticket is used up. recoveryHashes
     * are stored when the account has none yet; returns whether they were, or
     * null when the ticket is gone (used by another request).
     */
    public Boolean saveTotp(UUID user, String ticketHash, String sealedSecret, long step, List<String> recoveryHashes)
        throws SQLException {
        return transaction(c -> {
            if (!consume(c, ticketHash)) {
                return null;
            }
            ensureRow(c, user);
            update(c, "UPDATE iplweb_two_factor SET totp_secret = ?, totp_last_step = ?, failures = 0, "
                + "locked_until = NULL WHERE eperson_id = ?", sealedSecret, step, user);
            return firstRecoveryCodes(c, user, recoveryHashes);
        });
    }

    /** Adds a security key; like saveTotp. */
    public Boolean saveKey(UUID user, String ticketHash, Key key, List<String> recoveryHashes) throws SQLException {
        return transaction(c -> {
            if (!consume(c, ticketHash)) {
                return null;
            }
            ensureRow(c, user);
            update(c, "INSERT INTO iplweb_two_factor_key (credential_id, eperson_id, name, public_key, sign_count) "
                + "VALUES (?, ?, ?, ?, ?)", key.id(), user, key.name(), key.publicKey(), key.signCount());
            return firstRecoveryCodes(c, user, recoveryHashes);
        });
    }

    private static boolean firstRecoveryCodes(Connection c, UUID user, List<String> hashes) throws SQLException {
        if (account(c, user).recoveryCodes() > 0) {
            return false;
        }
        insertRecoveryCodes(c, user, hashes);
        return true;
    }

    private static void insertRecoveryCodes(Connection c, UUID user, List<String> hashes) throws SQLException {
        for (String hash : hashes) {
            update(c, "INSERT INTO iplweb_two_factor_recovery (eperson_id, code_hash) VALUES (?, ?)", user, hash);
        }
    }

    public void replaceRecoveryCodes(UUID user, List<String> hashes) throws SQLException {
        transaction(c -> {
            lock(c, user);
            update(c, "DELETE FROM iplweb_two_factor_recovery WHERE eperson_id = ?", user);
            insertRecoveryCodes(c, user, hashes);
            return null;
        });
    }

    public void removeTotp(UUID user) throws SQLException {
        transaction(c -> {
            lock(c, user);
            update(c, "UPDATE iplweb_two_factor SET totp_secret = NULL WHERE eperson_id = ?", user);
            removeWhenEmpty(c, user);
            return null;
        });
    }

    public boolean removeKey(UUID user, String credentialId) throws SQLException {
        return transaction(c -> {
            lock(c, user);
            boolean removed = update(c, "DELETE FROM iplweb_two_factor_key WHERE eperson_id = ? AND credential_id = ?",
                                     user, credentialId) > 0;
            removeWhenEmpty(c, user);
            return removed;
        });
    }

    /** Without an app and keys the second step is off; its recovery codes go too. */
    private static void removeWhenEmpty(Connection c, UUID user) throws SQLException {
        if (!account(c, user).active()) {
            update(c, "DELETE FROM iplweb_two_factor WHERE eperson_id = ?", user);
        }
    }

    // ---- checking --------------------------------------------------------

    /**
     * Checks a code of the app (matcher) or a recovery code (its hash) and
     * uses it up. The row lock makes parallel attempts wait for each other,
     * so neither the limit of attempts nor "a code works once" can be raced.
     */
    public Outcome useCode(UUID user, CodeMatcher matcher, String recoveryHash) throws SQLException {
        return transaction(c -> {
            String secret;
            long lastStep;
            int failures;
            Instant lockedUntil;
            try (PreparedStatement s = prepare(c,
                     "SELECT * FROM iplweb_two_factor WHERE eperson_id = ? FOR UPDATE", user);
                 ResultSet rs = s.executeQuery()) {
                if (!rs.next()) {
                    return Outcome.INVALID;
                }
                secret = rs.getString("totp_secret");
                lastStep = rs.getLong("totp_last_step");
                failures = rs.getInt("failures");
                lockedUntil = instant(rs, "locked_until");
            }
            Instant now = Instant.now();
            if (lockedUntil != null && lockedUntil.isAfter(now)) {
                return Outcome.LOCKED;
            }
            long step = secret == null ? -1 : matcher.match(secret, lastStep);
            if (step >= 0) {
                update(c, "UPDATE iplweb_two_factor SET totp_last_step = ?, failures = 0, locked_until = NULL "
                    + "WHERE eperson_id = ?", step, user);
                return Outcome.OK;
            }
            if (update(c, "DELETE FROM iplweb_two_factor_recovery WHERE eperson_id = ? AND code_hash = ?",
                       user, recoveryHash) > 0) {
                update(c, "UPDATE iplweb_two_factor SET failures = 0, locked_until = NULL WHERE eperson_id = ?", user);
                return Outcome.OK;
            }
            boolean lock = failures + 1 >= MAX_FAILURES;
            update(c, "UPDATE iplweb_two_factor SET failures = ?, locked_until = ?::timestamptz WHERE eperson_id = ?",
                   lock ? 0 : failures + 1, lock ? now.plus(LOCK) : null, user);
            return lock ? Outcome.LOCKED : Outcome.INVALID;
        });
    }

    public void keyUsed(String credentialId, long signCount) throws SQLException {
        transaction(c -> update(c, "UPDATE iplweb_two_factor_key SET sign_count = ?, last_used = now() "
            + "WHERE credential_id = ?", signCount, credentialId));
    }

    // ---- tickets ---------------------------------------------------------

    public void saveTicket(String hash, Ticket ticket) throws SQLException {
        transaction(c -> {
            update(c, "DELETE FROM iplweb_two_factor_ticket WHERE expires < now()");
            return update(c, "INSERT INTO iplweb_two_factor_ticket "
                + "(ticket_hash, eperson_id, purpose, method, data, expires) VALUES (?, ?, ?, ?, ?, ?)",
                hash, ticket.user(), ticket.purpose(), ticket.method(), ticket.data(),
                Instant.now().plus(TICKET_LIFE));
        });
    }

    /** The ticket, or null when it is unknown, expired or for something else. */
    public Ticket ticket(String hash, String purpose) throws SQLException {
        return transaction(c -> {
            try (PreparedStatement s = prepare(c, "SELECT * FROM iplweb_two_factor_ticket "
                     + "WHERE ticket_hash = ? AND purpose = ? AND expires > now()", hash, purpose);
                 ResultSet rs = s.executeQuery()) {
                return rs.next() ? new Ticket(rs.getObject("eperson_id", UUID.class), rs.getString("purpose"),
                                              rs.getString("method"), rs.getString("data")) : null;
            }
        });
    }

    /** Uses a ticket up; false when another request already did. */
    public boolean consume(String hash) throws SQLException {
        return transaction(c -> consume(c, hash));
    }

    private static boolean consume(Connection c, String hash) throws SQLException {
        return update(c, "DELETE FROM iplweb_two_factor_ticket WHERE ticket_hash = ? AND expires > now()", hash) > 0;
    }
}
