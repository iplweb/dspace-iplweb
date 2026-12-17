/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.cms;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.dspace.authorize.AuthorizeException;
import org.dspace.content.Item;
import org.dspace.content.MetadataValue;
import org.dspace.content.Site;
import org.dspace.content.factory.ContentServiceFactory;
import org.dspace.content.service.SiteService;
import org.dspace.core.Context;

/**
 * Moves the news items marked hidden out of the public Site field
 * {@code dspace.cms.news} into {@code dspace.cms.news-hidden}, which the REST
 * API returns to site administrators only ({@code metadata.hide.dspace.cms.news-hidden},
 * set in dspace.cfg at build time; docs/news.md#storage).
 * <p>
 * Before 0.5.4 the UIs kept hidden items in the public field, where anyone
 * could read them through {@code /server/api/core/sites}. The UIs now write
 * them to the hidden field; this moves the ones stored earlier (and any
 * written since by a UI of an older version). Run by the backend entrypoint at
 * every start, after the registry files are loaded; changes nothing when no
 * public value is a hidden item. Values that are not news items stay where
 * they are.
 * <p>
 * Run with {@code dspace dsrun pl.iplweb.dspace.cms.MoveHiddenNews}.
 */
public final class MoveHiddenNews {

    static final String SCHEMA = "dspace";
    static final String ELEMENT = "cms";
    static final String PUBLIC_QUALIFIER = "news";
    static final String HIDDEN_QUALIFIER = "news-hidden";

    private static final String LOG_PREFIX = "news: ";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private MoveHiddenNews() {
    }

    public static void main(String[] args) throws SQLException, AuthorizeException {
        if (args.length != 0) {
            System.err.println("usage: dspace dsrun " + MoveHiddenNews.class.getName());
            System.exit(2);
        }
        Context context = new Context();
        try {
            context.turnOffAuthorisationSystem();
            SiteService siteService = ContentServiceFactory.getInstance().getSiteService();
            Site site = siteService.findSite(context);
            if (site == null) {
                log("no Site object yet, nothing to do");
                return;
            }
            List<MetadataValue> toMove = new ArrayList<>();
            for (MetadataValue value : siteService.getMetadata(site, SCHEMA, ELEMENT, PUBLIC_QUALIFIER, Item.ANY)) {
                if (isHiddenItem(value.getValue())) {
                    toMove.add(value);
                }
            }
            if (!toMove.isEmpty()) {
                for (MetadataValue value : toMove) {
                    siteService.addMetadata(context, site, SCHEMA, ELEMENT, HIDDEN_QUALIFIER, value.getLanguage(),
                                            value.getValue());
                }
                siteService.removeMetadataValues(context, site, toMove);
                siteService.update(context, site);
                log(toMove.size() + " hidden item(s) moved from dspace.cms.news to dspace.cms.news-hidden"
                        + " (administrators only)");
            }
            context.restoreAuthSystemState();
            context.complete();
        } finally {
            if (context.isValid()) {
                context.abort();
            }
        }
    }

    /** Whether a stored value is a JSON object with {@code "hidden": true}. */
    static boolean isHiddenItem(String value) {
        if (value == null || value.isBlank()) {
            return false;
        }
        JsonNode node;
        try {
            node = MAPPER.readTree(value);
        } catch (JsonProcessingException e) {
            return false; // not JSON: not a news item, left where it is
        }
        if (node == null || !node.isObject()) {
            return false;
        }
        JsonNode hidden = node.get("hidden");
        return hidden != null && hidden.isBoolean() && hidden.booleanValue();
    }

    private static void log(String message) {
        System.out.println(LOG_PREFIX + message);
    }
}
