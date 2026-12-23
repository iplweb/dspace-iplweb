/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.twofactor;

import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.Base64;
import java.util.Locale;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.commons.lang3.StringUtils;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.dspace.authenticate.AuthenticationMethod;
import org.dspace.authenticate.AuthenticationServiceImpl;
import org.dspace.core.Context;
import org.dspace.eperson.EPerson;
import pl.iplweb.dspace.twofactor.TwoFactorService.Problem;
import pl.iplweb.dspace.twofactor.TwoFactorService.RefusedException;
import pl.iplweb.dspace.twofactor.TwoFactorService.Started;
import pl.iplweb.dspace.twofactor.TwoFactorStore.Account;
import pl.iplweb.dspace.twofactor.TwoFactorStore.Ticket;

/**
 * DSpace's authentication service with the second step (docs/two-factor.md).
 * <p>
 * Every login with a password goes through authenticate(): the REST API
 * (POST /api/authn/login) and SWORD. For an account with the second step a
 * right password alone is refused like a wrong one, and the REST API's answer
 * carries a ticket for the second step in the header {@value #HEADER} (set by
 * StatelessLoginFilter, patches/two-factor-login-header.patch). The second
 * request to the same address has the ticket and a code or a security key's
 * answer. Clients that can ask for the code at once send it with the password.
 * <p>
 * Logins through other services (Shibboleth, ORCID, OIDC, SAML) are implicit
 * methods and are not asked: that is up to the service.
 */
public class TwoFactorAuthenticationServiceImpl extends AuthenticationServiceImpl {

    private static final Logger log = LogManager.getLogger(TwoFactorAuthenticationServiceImpl.class);

    /** Request attribute with the value of the response header HEADER. */
    public static final String ATTRIBUTE = "iplweb.two-factor";
    public static final String HEADER = "X-DSpace-Two-Factor";

    static final String TICKET = "twoFactorTicket";
    static final String CODE = "twoFactorCode";
    static final String ASSERTION = "twoFactorAssertion";

    private static final ObjectMapper JSON = new ObjectMapper();

    protected TwoFactorAuthenticationServiceImpl() {
        super();
    }

    @Override
    public int authenticate(Context context, String username, String password, String realm,
                            HttpServletRequest request) {
        TwoFactorService service = TwoFactorService.getInstance();
        if (!service.isEnabled()) {
            return super.authenticate(context, username, password, realm, request);
        }
        try {
            String ticket = request == null ? null : request.getParameter(TICKET);
            if (StringUtils.isNotBlank(ticket)) {
                return secondStep(service, context, ticket, request);
            }
            int result = super.authenticate(context, username, password, realm, request);
            if (result != AuthenticationMethod.SUCCESS) {
                return result;
            }
            boolean allowed = false;
            try {
                allowed = passwordAccepted(service, context, request);
            } finally {
                if (!allowed) {
                    forget(context, request);
                }
            }
            return allowed ? result : AuthenticationMethod.BAD_CREDENTIALS;
        } catch (SQLException e) {
            // refuse rather than let a login skip the second step
            throw new IllegalStateException("two-factor login: database error", e);
        }
    }

    /** After a right password: is that enough? If not, says in the request what comes next. */
    private boolean passwordAccepted(TwoFactorService service, Context context, HttpServletRequest request)
        throws SQLException {
        EPerson user = context.getCurrentUser();
        if (user == null) {
            return true;
        }
        Account account = service.account(user.getID());
        if (!account.active()) {
            return true;
        }
        if (request == null) {
            log.info("two-factor: login without a request (SWORD) refused, eperson={}", user.getID());
            return false;
        }
        Problem problem = null;
        String code = request.getParameter(CODE);
        if (StringUtils.isNotBlank(code)) {
            try {
                service.checkCode(user.getID(), code);
                return true;
            } catch (RefusedException e) {
                problem = e.getProblem();
            }
        }
        Started started = service.startCheck(user.getID(), account, TwoFactorService.LOGIN,
                                             context.getAuthenticationMethod());
        announce(request, account, started.ticket(), started.publicKey(), problem);
        return false;
    }

    private int secondStep(TwoFactorService service, Context context, String ticket, HttpServletRequest request)
        throws SQLException {
        Ticket saved = service.ticket(ticket, TwoFactorService.LOGIN);
        if (saved == null) {
            announce(request, null, null, null, Problem.EXPIRED);
            return AuthenticationMethod.BAD_CREDENTIALS;
        }
        UUID id = saved.user();
        String assertion = request.getParameter(ASSERTION);
        try {
            service.check(id, request.getParameter(CODE), ticket, TwoFactorService.LOGIN, assertion);
            // a security key's check has used the ticket up already
            if (StringUtils.isBlank(assertion) && !service.consume(ticket)) {
                throw new RefusedException(Problem.EXPIRED);
            }
        } catch (RefusedException e) {
            boolean again = e.getProblem() != Problem.EXPIRED;
            announce(request, again ? service.account(id) : null, again ? ticket : null,
                     again ? TwoFactorService.publicKey(saved) : null, e.getProblem());
            return AuthenticationMethod.BAD_CREDENTIALS;
        }
        EPerson user = ePersonService.find(context, id);
        if (user == null || !user.canLogIn() || user.getRequireCertificate()) {
            return AuthenticationMethod.BAD_ARGS; // blocked between the two steps
        }
        context.setCurrentUser(user);
        context.setAuthenticationMethod(saved.method());
        // what the method itself sets after a right password (its special groups depend on it)
        request.setAttribute(attribute(saved.method()), true);
        updateLastActiveDate(context);
        log.info("two-factor: login, eperson={}, method={}", id, saved.method());
        return AuthenticationMethod.SUCCESS;
    }

    /** PasswordAuthentication: "password.authenticated", LDAPAuthentication: "ldap.authenticated". */
    private static String attribute(String method) {
        return method + ".authenticated";
    }

    private static void forget(Context context, HttpServletRequest request) {
        if (request != null && context.getAuthenticationMethod() != null) {
            request.removeAttribute(attribute(context.getAuthenticationMethod()));
        }
        context.setCurrentUser(null);
        context.setAuthenticationMethod(null);
    }

    private static void announce(HttpServletRequest request, Account account, String ticket, JsonNode publicKey,
                                 Problem problem) {
        ObjectNode body = JSON.createObjectNode();
        if (problem != null) {
            body.put("error", problem.name().toLowerCase(Locale.ROOT));
        }
        if (account != null) {
            body.put("ticket", ticket);
            ArrayNode methods = body.putArray("methods");
            if (account.totpSecret() != null) {
                methods.add("totp");
            }
            if (!account.keys().isEmpty()) {
                methods.add("key");
            }
            if (account.recoveryCodes() > 0) {
                methods.add("recovery");
            }
            if (publicKey != null) {
                body.set("publicKey", publicKey);
            }
        }
        request.setAttribute(ATTRIBUTE, Base64.getUrlEncoder().withoutPadding()
            .encodeToString(body.toString().getBytes(StandardCharsets.UTF_8)));
    }

    /**
     * Is this the logged-in user's password (DSpace's or LDAP)? For changes of
     * the second step. Asks the methods with the request's own Context: a
     * second one would share its database session.
     */
    public boolean isCurrentPassword(Context context, String password, HttpServletRequest request)
        throws SQLException {
        EPerson user = context.getCurrentUser();
        if (user == null || StringUtils.isEmpty(password)) {
            return false;
        }
        for (AuthenticationMethod method : getAuthenticationMethodStack()) {
            if (method.isImplicit()) {
                continue;
            }
            String name = "ldap".equals(method.getName()) && StringUtils.isNotBlank(user.getNetid())
                ? user.getNetid() : user.getEmail();
            try {
                if (method.authenticate(context, name, password, null, request) == AuthenticationMethod.SUCCESS
                    && context.getCurrentUser() != null && user.getID().equals(context.getCurrentUser().getID())) {
                    return true;
                }
            } finally {
                context.setCurrentUser(user);
            }
        }
        return false;
    }
}
