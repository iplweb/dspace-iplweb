/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;

import pl.iplweb.dspace.twofactor.SecretBox;
import pl.iplweb.dspace.twofactor.Totp;

/**
 * Two-factor login (docs/two-factor.md): the codes against RFC 6238, the
 * encryption of the secrets, and the wiring in core-services.xml. Run at
 * build time: java -cp '/dspace/lib/*' TwoFactorTest.java /dspace/config
 */
public class TwoFactorTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    public static void main(String[] args) throws Exception {
        // RFC 6238, appendix B (SHA-1), the last six of the eight digits
        byte[] rfc = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);
        long[] times = {59, 1111111109L, 1111111111L, 1234567890L, 2000000000L, 20000000000L};
        String[] codes = {"287082", "081804", "050471", "005924", "279037", "353130"};
        for (int i = 0; i < times.length; i++) {
            check(Totp.code(rfc, times[i] / 30).equals(codes[i]), "RFC 6238 code at " + times[i]);
        }
        check(Totp.base32(rfc).equals("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"), "base32");

        long now = 1234567890L;
        long step = now / 30;
        check(Totp.match(rfc, "005924", now, 0) == step, "the current code");
        check(Totp.match(rfc, Totp.code(rfc, step - 1), now, 0) == step - 1, "the previous code");
        check(Totp.match(rfc, Totp.code(rfc, step + 1), now, 0) == step + 1, "a clock 30 s ahead");
        check(Totp.match(rfc, Totp.code(rfc, step - 2), now, 0) == -1, "too old");
        check(Totp.match(rfc, "005924", now, step) == -1, "a used code");
        check(Totp.match(rfc, "", now, 0) == -1 && Totp.match(rfc, "żółć", now, 0) == -1, "not a code");

        check(Totp.uri("Repo: Żak", "a+b@example.org", rfc).equals(
            "otpauth://totp/Repo%20%20%C5%BBak:a%2Bb%40example.org?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
                + "&issuer=Repo%20%20%C5%BBak&algorithm=SHA1&digits=6&period=30"), "otpauth address");

        byte[] secret = Totp.newSecret(new SecureRandom());
        SecretBox box = new SecretBox("k".repeat(64));
        String sealed = box.seal(secret, "ann");
        check(java.util.Arrays.equals(box.open(sealed, "ann"), secret), "encryption");
        check(!sealed.equals(box.seal(secret, "ann")), "a new IV each time");
        refused(box, sealed, "bob");
        refused(new SecretBox("x".repeat(64)), sealed, "ann");

        String xml = Files.readString(Path.of(args[0] + File.separator + "spring/api/core-services.xml"));
        check(xml.contains("<bean class=\"pl.iplweb.dspace.twofactor.TwoFactorAuthenticationServiceImpl\"/>")
              && !xml.contains("\"org.dspace.authenticate.AuthenticationServiceImpl\""), "core-services.xml");
        Class.forName("pl.iplweb.dspace.twofactor.TwoFactorAuthenticationServiceImpl");
        Class.forName("com.yubico.webauthn.RelyingParty");
        System.out.println("TwoFactorTest: OK");
    }

    private static void refused(SecretBox box, String sealed, String owner) {
        try {
            box.open(sealed, owner);
        } catch (GeneralSecurityException e) {
            return; // expected
        }
        throw new AssertionError("a secret opened with the wrong key or owner");
    }
}
