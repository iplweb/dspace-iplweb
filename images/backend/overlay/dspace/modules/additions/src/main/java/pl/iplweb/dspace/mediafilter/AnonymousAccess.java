/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.mediafilter;

import java.sql.SQLException;

import org.dspace.authorize.factory.AuthorizeServiceFactory;
import org.dspace.authorize.service.AuthorizeService;
import org.dspace.content.Bitstream;
import org.dspace.content.DSpaceObject;
import org.dspace.content.Item;
import org.dspace.core.Constants;
import org.dspace.core.Context;
import org.dspace.services.ConfigurationService;
import org.dspace.services.factory.DSpaceServicesFactory;

/**
 * Whether an anonymous visitor may read a file, asked of DSpace's own
 * authorisation ({@link AuthorizeService#authorizeActionBoolean} for no
 * e-person), so it covers what the REST API checks before a download: READ
 * granted to Anonymous directly or through a group that contains it, embargo
 * (a policy whose start date is still in the future), policies of an item that
 * is not installed yet. The item itself must be readable too: a file of an
 * item hidden from anonymous visitors counts as not public.
 * <p>
 * The command-line tools (filter-media, our {@link DerivativeAccessSync}) run
 * with the authorisation system turned off, in which state DSpace answers
 * "allowed" to every question; {@link #canRead} turns it back on for the
 * question and restores the previous state afterwards.
 */
public final class AnonymousAccess {

    /** dspace.cfg key (from TEXT_EXTRACTION_PUBLIC_ONLY in .env, see docker-compose.yml). */
    public static final String PUBLIC_ONLY_KEY = "iplweb.text-extraction.public-only";

    private AnonymousAccess() {
    }

    /**
     * Whether text is extracted (and kept) only for files anonymous visitors
     * may read: {@value #PUBLIC_ONLY_KEY}, on unless set to false (false is
     * upstream's behaviour: text of every file, searchable by all who see the
     * item). docker-compose.yml always sets it, from TEXT_EXTRACTION_PUBLIC_ONLY
     * (default true).
     */
    public static boolean publicOnly() {
        ConfigurationService config = DSpaceServicesFactory.getInstance().getConfigurationService();
        return config.getBooleanProperty(PUBLIC_ONLY_KEY, true);
    }

    /** Whether an anonymous visitor may read both the item and the file. */
    public static boolean canRead(Context context, Item item, Bitstream bitstream) throws SQLException {
        return canRead(context, item) && canRead(context, bitstream);
    }

    /** Whether an anonymous visitor may read {@code dso} (READ, for no e-person). */
    public static boolean canRead(Context context, DSpaceObject dso) throws SQLException {
        AuthorizeService authorizeService = AuthorizeServiceFactory.getInstance().getAuthorizeService();
        // Undo every level of "authorisation off" (each restore pops one),
        // then turn it off again as many times, which rebuilds the same stack.
        int levels = 0;
        while (context.ignoreAuthorization()) {
            context.restoreAuthSystemState();
            levels++;
        }
        try {
            return authorizeService.authorizeActionBoolean(context, null, dso, Constants.READ, false);
        } finally {
            for (int i = 0; i < levels; i++) {
                context.turnOffAuthorisationSystem();
            }
        }
    }
}
