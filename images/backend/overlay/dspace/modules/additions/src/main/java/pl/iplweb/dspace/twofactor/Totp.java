/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.twofactor;

import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Time-based one-time passwords (RFC 6238) with the parameters every
 * authenticator app supports: HMAC-SHA-1, 6 digits, 30 seconds.
 */
public final class Totp {

    public static final int PERIOD_S = 30;
    private static final int DIGITS = 6;
    private static final int SECRET_BYTES = 20;
    /** Accepted clock difference, in periods to either side. */
    private static final int WINDOW = 1;
    private static final String BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    private Totp() {
    }

    public static byte[] newSecret(SecureRandom random) {
        byte[] secret = new byte[SECRET_BYTES];
        random.nextBytes(secret);
        return secret;
    }

    /** The code of a time step (seconds since the epoch / 30). */
    public static String code(byte[] secret, long step) {
        byte[] hash;
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(secret, "HmacSHA1"));
            hash = mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA1 is not available", e);
        }
        int offset = hash[hash.length - 1] & 0xf;
        int number = ByteBuffer.wrap(hash, offset, 4).getInt() & 0x7fffffff;
        return String.format(Locale.ROOT, "%0" + DIGITS + "d", number % 1_000_000);
    }

    /**
     * The time step a code belongs to, or -1 when it is wrong. Steps up to
     * lastStep are refused: a code works once.
     */
    public static long match(byte[] secret, String code, long epochSecond, long lastStep) {
        long now = epochSecond / PERIOD_S;
        long found = -1;
        for (long step = now - WINDOW; step <= now + WINDOW; step++) {
            boolean equal = MessageDigest.isEqual(code(secret, step).getBytes(StandardCharsets.US_ASCII),
                                                  code.getBytes(StandardCharsets.UTF_8));
            if (equal && step > lastStep && found < 0) {
                found = step;
            }
        }
        return found;
    }

    public static String base32(byte[] data) {
        StringBuilder out = new StringBuilder();
        int buffer = 0;
        int bits = 0;
        for (byte b : data) {
            buffer = (buffer << 8) | (b & 0xff);
            bits += 8;
            while (bits >= 5) {
                out.append(BASE32.charAt((buffer >> (bits - 5)) & 31));
                bits -= 5;
            }
            buffer &= (1 << bits) - 1;
        }
        if (bits > 0) {
            out.append(BASE32.charAt((buffer << (5 - bits)) & 31));
        }
        return out.toString();
    }

    /** The otpauth:// address that authenticator apps read from a QR code. */
    public static String uri(String issuer, String account, byte[] secret) {
        // a colon separates issuer and account in the label
        String name = issuer.replace(':', ' ').trim();
        return "otpauth://totp/" + encode(name) + ":" + encode(account)
            + "?secret=" + base32(secret) + "&issuer=" + encode(name)
            + "&algorithm=SHA1&digits=" + DIGITS + "&period=" + PERIOD_S;
    }

    private static String encode(String text) {
        return URLEncoder.encode(text, StandardCharsets.UTF_8).replace("+", "%20");
    }
}
