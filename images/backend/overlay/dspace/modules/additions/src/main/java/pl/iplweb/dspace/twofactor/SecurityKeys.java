/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.twofactor;

import java.io.IOException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.yubico.webauthn.AssertionRequest;
import com.yubico.webauthn.AssertionResult;
import com.yubico.webauthn.CredentialRepository;
import com.yubico.webauthn.FinishAssertionOptions;
import com.yubico.webauthn.FinishRegistrationOptions;
import com.yubico.webauthn.RegisteredCredential;
import com.yubico.webauthn.RegistrationResult;
import com.yubico.webauthn.RelyingParty;
import com.yubico.webauthn.StartAssertionOptions;
import com.yubico.webauthn.StartRegistrationOptions;
import com.yubico.webauthn.data.AuthenticatorSelectionCriteria;
import com.yubico.webauthn.data.ByteArray;
import com.yubico.webauthn.data.PublicKeyCredential;
import com.yubico.webauthn.data.PublicKeyCredentialCreationOptions;
import com.yubico.webauthn.data.PublicKeyCredentialDescriptor;
import com.yubico.webauthn.data.RelyingPartyIdentity;
import com.yubico.webauthn.data.ResidentKeyRequirement;
import com.yubico.webauthn.data.UserIdentity;
import com.yubico.webauthn.data.UserVerificationRequirement;
import com.yubico.webauthn.data.exception.Base64UrlException;
import com.yubico.webauthn.exception.AssertionFailedException;
import com.yubico.webauthn.exception.RegistrationFailedException;

/**
 * Security keys (WebAuthn/FIDO2) as the second step, checked by Yubico's
 * java-webauthn-server. The key proves possession only: the password was the
 * first step, so no PIN is asked for (user verification "discouraged").
 * <p>
 * Keys belong to the host of dspace.ui.url and work on that address only. The
 * library's "username" is the account's UUID.
 */
class SecurityKeys {

    /** The answer of the browser is wrong, or cannot be read. */
    static class KeyException extends Exception {
        KeyException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    private final RelyingParty relyingParty;

    SecurityKeys(String uiUrl, String siteName, TwoFactorStore store) {
        URI uri = URI.create(uiUrl);
        String origin = uri.getScheme() + "://" + uri.getHost();
        boolean defaultPort = uri.getPort() < 0
            || uri.getPort() == ("https".equals(uri.getScheme()) ? 443 : 80);
        this.relyingParty = RelyingParty.builder()
            .identity(RelyingPartyIdentity.builder().id(uri.getHost()).name(siteName).build())
            .credentialRepository(new Repository(store))
            .origins(Set.of(defaultPort ? origin : origin + ":" + uri.getPort()))
            .build();
    }

    PublicKeyCredentialCreationOptions startRegistration(UUID user, String email, String displayName) {
        return relyingParty.startRegistration(StartRegistrationOptions.builder()
            .user(UserIdentity.builder().name(user.toString()).displayName(displayName).id(handle(user)).build())
            .authenticatorSelection(AuthenticatorSelectionCriteria.builder()
                .residentKey(ResidentKeyRequirement.DISCOURAGED)
                .userVerification(UserVerificationRequirement.DISCOURAGED)
                .build())
            .build());
    }

    TwoFactorStore.Key finishRegistration(UUID user, String optionsJson, String credentialJson, String name)
        throws KeyException {
        try {
            RegistrationResult result = relyingParty.finishRegistration(FinishRegistrationOptions.builder()
                .request(PublicKeyCredentialCreationOptions.fromJson(optionsJson))
                .response(PublicKeyCredential.parseRegistrationResponseJson(credentialJson))
                .build());
            return new TwoFactorStore.Key(result.getKeyId().getId().getBase64Url(), user, name,
                result.getPublicKeyCose().getBase64Url(), result.getSignatureCount(), null, null);
        } catch (RegistrationFailedException | IOException | IllegalArgumentException e) {
            throw new KeyException("security key not registered: " + e.getMessage(), e);
        }
    }

    AssertionRequest startAssertion(UUID user) {
        return relyingParty.startAssertion(StartAssertionOptions.builder()
            .username(user.toString())
            .userVerification(UserVerificationRequirement.DISCOURAGED)
            .build());
    }

    AssertionResult finishAssertion(UUID user, String requestJson, String credentialJson) throws KeyException {
        try {
            AssertionResult result = relyingParty.finishAssertion(FinishAssertionOptions.builder()
                .request(AssertionRequest.fromJson(requestJson))
                .response(PublicKeyCredential.parseAssertionResponseJson(credentialJson))
                .build());
            if (!result.isSuccess() || !user.toString().equals(result.getUsername())) {
                throw new KeyException("the security key belongs to another account", null);
            }
            return result;
        } catch (AssertionFailedException | IOException | IllegalArgumentException e) {
            throw new KeyException("security key refused: " + e.getMessage(), e);
        }
    }

    static String json(PublicKeyCredentialCreationOptions options) {
        try {
            return options.toJson();
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    static String json(AssertionRequest request) {
        try {
            return request.toJson();
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    static ByteArray handle(UUID user) {
        return new ByteArray(ByteBuffer.allocate(16)
            .putLong(user.getMostSignificantBits()).putLong(user.getLeastSignificantBits()).array());
    }

    static UUID user(ByteArray handle) {
        if (handle.size() != 16) {
            return null;
        }
        ByteBuffer bytes = ByteBuffer.wrap(handle.getBytes());
        return new UUID(bytes.getLong(), bytes.getLong());
    }

    /** The library's view of the stored keys. */
    private record Repository(TwoFactorStore store) implements CredentialRepository {

        @Override
        public Set<PublicKeyCredentialDescriptor> getCredentialIdsForUsername(String username) {
            try {
                return store.account(UUID.fromString(username)).keys().stream()
                    .map(k -> PublicKeyCredentialDescriptor.builder().id(bytes(k.id())).build())
                    .collect(Collectors.toSet());
            } catch (SQLException e) {
                throw new IllegalStateException(e);
            }
        }

        @Override
        public Optional<ByteArray> getUserHandleForUsername(String username) {
            return Optional.of(handle(UUID.fromString(username)));
        }

        @Override
        public Optional<String> getUsernameForUserHandle(ByteArray userHandle) {
            return Optional.ofNullable(user(userHandle)).map(UUID::toString);
        }

        @Override
        public Optional<RegisteredCredential> lookup(ByteArray credentialId, ByteArray userHandle) {
            UUID user = user(userHandle);
            return find(credentialId).stream().filter(k -> k.user().equals(user)).map(Repository::credential)
                .findFirst();
        }

        @Override
        public Set<RegisteredCredential> lookupAll(ByteArray credentialId) {
            return find(credentialId).stream().map(Repository::credential).collect(Collectors.toSet());
        }

        private List<TwoFactorStore.Key> find(ByteArray credentialId) {
            try {
                return store.keysById(credentialId.getBase64Url());
            } catch (SQLException e) {
                throw new IllegalStateException(e);
            }
        }

        private static RegisteredCredential credential(TwoFactorStore.Key key) {
            return RegisteredCredential.builder()
                .credentialId(bytes(key.id()))
                .userHandle(handle(key.user()))
                .publicKeyCose(bytes(key.publicKey()))
                .signatureCount(key.signCount())
                .build();
        }

        private static ByteArray bytes(String base64Url) {
            try {
                return ByteArray.fromBase64Url(base64Url);
            } catch (Base64UrlException e) {
                throw new IllegalStateException("damaged security key in the database", e);
            }
        }
    }
}
