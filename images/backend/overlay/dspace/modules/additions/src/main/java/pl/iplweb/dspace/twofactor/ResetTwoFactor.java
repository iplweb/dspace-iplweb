/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.twofactor;

import org.dspace.core.Context;
import org.dspace.eperson.EPerson;
import org.dspace.eperson.factory.EPersonServiceFactory;

/**
 * Turns the second login step of an account off, for somebody who lost the
 * phone, the keys and the recovery codes:
 * <pre>dspace dsrun pl.iplweb.dspace.twofactor.ResetTwoFactor user@example.org</pre>
 */
public final class ResetTwoFactor {

    private ResetTwoFactor() {
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 1 || args[0].startsWith("-")) {
            System.err.println("usage: dspace dsrun " + ResetTwoFactor.class.getName() + " <e-mail address>");
            System.exit(2);
        }
        try (Context context = new Context(Context.Mode.READ_ONLY)) {
            EPerson user = EPersonServiceFactory.getInstance().getEPersonService().findByEmail(context, args[0]);
            if (user == null) {
                System.err.println("No account with the address " + args[0]);
                System.exit(1);
            }
            boolean had = TwoFactorService.getInstance().reset(user.getID());
            System.out.println(had ? "Two-factor login of " + args[0] + " is off now."
                : "The account " + args[0] + " had no two-factor login.");
        }
    }
}
