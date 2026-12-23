/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.rest.twofactor;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import jakarta.servlet.http.HttpServletRequest;
import org.dspace.app.rest.utils.ContextUtil;
import org.dspace.authenticate.factory.AuthenticateServiceFactory;
import org.dspace.eperson.EPerson;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import pl.iplweb.dspace.twofactor.TwoFactorAuthenticationServiceImpl;
import pl.iplweb.dspace.twofactor.TwoFactorService;
import pl.iplweb.dspace.twofactor.TwoFactorService.RefusedException;
import pl.iplweb.dspace.twofactor.TwoFactorService.Started;
import pl.iplweb.dspace.twofactor.TwoFactorStore.Account;

/**
 * /api/iplweb/two-factor: the second login step of the logged-in user's own
 * account (docs/two-factor.md#rest-api). Form parameters, JSON answers.
 * <p>
 * Every change needs a confirmation, so a session left open is not enough:
 * the password while the second step is off, a code or a security key once it
 * is on. Refused: 422 with "error" (password, invalid, locked, expired,
 * limit). Not available while acting as another user (X-On-Behalf-Of).
 */
@RestController
@RequestMapping("/api/iplweb/two-factor")
public class TwoFactorController {

    private static final Set<String> PASSWORD_METHODS = Set.of("password", "ldap");

    private final TwoFactorService service = TwoFactorService.getInstance();

    private static final class PasswordException extends Exception { }

    private static final class DisabledException extends Exception { }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @GetMapping
    public ResponseEntity<Map<String, Object>> status(HttpServletRequest request) throws SQLException {
        Map<String, Object> body = new LinkedHashMap<>();
        boolean enabled = service.isEnabled();
        body.put("enabled", enabled);
        if (enabled) {
            Account account = service.account(user(request).getID());
            // a login through another service is not asked for the second step
            body.put("passwordLogin",
                     PASSWORD_METHODS.contains(String.valueOf(
                         ContextUtil.obtainContext(request).getAuthenticationMethod())));
            body.put("active", account.active());
            body.put("totp", account.totpSecret() != null);
            body.put("recoveryCodes", account.recoveryCodes());
            body.put("keys", account.keys().stream().map(k -> {
                Map<String, Object> key = new LinkedHashMap<>();
                key.put("id", k.id());
                key.put("name", k.name());
                key.put("created", String.valueOf(k.created()));
                key.put("lastUsed", k.lastUsed() == null ? null : k.lastUsed().toString());
                return key;
            }).toList());
        }
        return ok(body);
    }

    /** A ticket, and the request for the browser when there are security keys, to confirm a change with. */
    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/confirm")
    public ResponseEntity<Map<String, Object>> confirm(HttpServletRequest request) throws Exception {
        requireEnabled();
        return started(service.startConfirm(user(request).getID()));
    }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/totp/start")
    public ResponseEntity<Map<String, Object>> startTotp(HttpServletRequest request) throws Exception {
        return started(service.startTotp(confirmed(request)));
    }

    /** The first code of the app proves that it is set up; it needs no other confirmation. */
    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/totp/finish")
    public ResponseEntity<Map<String, Object>> finishTotp(HttpServletRequest request, @RequestParam String ticket,
                                                          @RequestParam String code) throws Exception {
        requireEnabled();
        return codes(service.finishTotp(user(request).getID(), ticket, code));
    }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/totp/remove")
    public ResponseEntity<Map<String, Object>> removeTotp(HttpServletRequest request) throws Exception {
        service.removeTotp(confirmed(request).getID());
        return ok(Map.of());
    }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/keys/start")
    public ResponseEntity<Map<String, Object>> startKey(HttpServletRequest request) throws Exception {
        return started(service.startKey(confirmed(request)));
    }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/keys/finish")
    public ResponseEntity<Map<String, Object>> finishKey(HttpServletRequest request, @RequestParam String ticket,
                                                         @RequestParam String credential,
                                                         @RequestParam(required = false) String name)
        throws Exception {
        requireEnabled();
        return codes(service.finishKey(user(request).getID(), ticket, credential, name));
    }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/keys/remove")
    public ResponseEntity<Map<String, Object>> removeKey(HttpServletRequest request, @RequestParam String id)
        throws Exception {
        boolean removed = service.removeKey(confirmed(request).getID(), id);
        return removed ? ok(Map.of()) : ResponseEntity.notFound().build();
    }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/recovery-codes")
    public ResponseEntity<Map<String, Object>> recoveryCodes(HttpServletRequest request) throws Exception {
        EPerson user = confirmed(request);
        if (!service.account(user.getID()).active()) {
            return ResponseEntity.notFound().build();
        }
        return codes(service.replaceRecoveryCodes(user.getID()));
    }

    @PreAuthorize("hasAuthority('AUTHENTICATED')")
    @PostMapping("/disable")
    public ResponseEntity<Map<String, Object>> disable(HttpServletRequest request) throws Exception {
        service.reset(confirmed(request).getID());
        return ok(Map.of());
    }

    /** For administrators: does an account have the second step? */
    @PreAuthorize("hasAuthority('ADMIN')")
    @GetMapping("/users/{id}")
    public ResponseEntity<Map<String, Object>> ofUser(HttpServletRequest request, @PathVariable UUID id)
        throws SQLException {
        user(request);
        boolean enabled = service.isEnabled();
        return ok(Map.of("enabled", enabled, "active", enabled && service.account(id).active()));
    }

    /**
     * For administrators: turns the second step of somebody else off (lost
     * phone). Not of the own account, where a confirmation is needed.
     */
    @PreAuthorize("hasAuthority('ADMIN')")
    @PostMapping("/users/{id}/reset")
    public ResponseEntity<Map<String, Object>> resetUser(HttpServletRequest request, @PathVariable UUID id)
        throws Exception {
        requireEnabled();
        if (user(request).getID().equals(id)) {
            throw new AccessDeniedException("Turn off your own two-factor login in your profile");
        }
        return ok(Map.of("reset", service.reset(id)));
    }

    // ---- helpers -----------------------------------------------------------

    private static EPerson user(HttpServletRequest request) {
        if (request.getHeader("X-On-Behalf-Of") != null) {
            throw new AccessDeniedException("Not available while acting as another user");
        }
        return ContextUtil.obtainContext(request).getCurrentUser();
    }

    private void requireEnabled() throws DisabledException {
        if (!service.isEnabled()) {
            throw new DisabledException();
        }
    }

    /** The user, after the confirmation in the parameters password, or code, or ticket and assertion. */
    private EPerson confirmed(HttpServletRequest request)
        throws SQLException, DisabledException, PasswordException, RefusedException {
        requireEnabled();
        EPerson user = user(request);
        if (service.account(user.getID()).active()) {
            service.confirm(user.getID(), request.getParameter("code"), request.getParameter("ticket"),
                            request.getParameter("assertion"));
        } else {
            TwoFactorAuthenticationServiceImpl authentication = (TwoFactorAuthenticationServiceImpl)
                AuthenticateServiceFactory.getInstance().getAuthenticationService();
            if (!authentication.isCurrentPassword(ContextUtil.obtainContext(request),
                                                  request.getParameter("password"), request)) {
                throw new PasswordException();
            }
        }
        return user;
    }

    private static ResponseEntity<Map<String, Object>> started(Started started) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ticket", started.ticket());
        if (started.secret() != null) {
            body.put("secret", started.secret());
            body.put("uri", started.uri());
            body.put("qr", started.qr());
        }
        if (started.publicKey() != null) {
            body.put("publicKey", started.publicKey());
        }
        return ok(body);
    }

    private static ResponseEntity<Map<String, Object>> codes(List<String> codes) {
        return ok(Map.of("recoveryCodes", codes));
    }

    private static ResponseEntity<Map<String, Object>> ok(Map<String, Object> body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    private static ResponseEntity<Map<String, Object>> refused(String error) {
        return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY).cacheControl(CacheControl.noStore())
            .body(Map.of("error", error));
    }

    @ExceptionHandler(RefusedException.class)
    ResponseEntity<Map<String, Object>> refused(RefusedException e) {
        return refused(e.getProblem().name().toLowerCase(Locale.ROOT));
    }

    @ExceptionHandler(PasswordException.class)
    ResponseEntity<Map<String, Object>> wrongPassword(PasswordException e) {
        return refused("password");
    }

    @ExceptionHandler(DisabledException.class)
    ResponseEntity<Map<String, Object>> disabled(DisabledException e) {
        return ResponseEntity.notFound().build();
    }
}
