/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.statistics;

import java.io.IOException;
import java.sql.SQLException;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.apache.solr.client.solrj.SolrClient;
import org.apache.solr.client.solrj.SolrServerException;
import org.apache.solr.client.solrj.response.QueryResponse;
import org.dspace.content.Bitstream;
import org.dspace.content.Bundle;
import org.dspace.content.Collection;
import org.dspace.content.Community;
import org.dspace.content.DSpaceObject;
import org.dspace.content.Item;
import org.dspace.content.factory.ContentServiceFactory;
import org.dspace.content.service.BitstreamService;
import org.dspace.content.service.CollectionService;
import org.dspace.content.service.CommunityService;
import org.dspace.content.service.ItemService;
import org.dspace.core.Constants;
import org.dspace.core.Context;
import org.dspace.services.ConfigurationService;
import org.dspace.services.factory.DSpaceServicesFactory;
import org.dspace.statistics.SolrStatisticsCore;

/**
 * Builds the file downloads report (docs/statistics.md#file-downloads): one query of the
 * statistics core ({@link DownloadsQuery}), then the names of the items, files
 * and owning collections from the database. With zeros, also every file of
 * the ORIGINAL bundles of the items in scope (archived items: what
 * {@link ItemService#findAll} and {@link ItemService#findByCollection} give)
 * that has no download in the period.
 * <p>
 * Not supported: a statistics core sharded by year
 * (usage-statistics.shardedByYear = true): only the current core is read.
 */
public class DownloadsReportService {

    private static final Logger log = LogManager.getLogger(DownloadsReportService.class);

    private final ItemService itemService = ContentServiceFactory.getInstance().getItemService();
    private final BitstreamService bitstreamService = ContentServiceFactory.getInstance().getBitstreamService();
    private final CollectionService collectionService = ContentServiceFactory.getInstance().getCollectionService();
    private final CommunityService communityService = ContentServiceFactory.getInstance().getCommunityService();
    private final ConfigurationService config = DSpaceServicesFactory.getInstance().getConfigurationService();

    /** The community, collection or item of an id, or null when there is none. */
    public DSpaceObject scope(Context context, UUID id) throws SQLException {
        Community community = communityService.find(context, id);
        if (community != null) {
            return community;
        }
        Collection collection = collectionService.find(context, id);
        if (collection != null) {
            return collection;
        }
        return itemService.find(context, id);
    }

    public DownloadsReport report(Context context, DownloadsQuery query, DSpaceObject scope, boolean zeros)
        throws SQLException, SolrServerException, IOException {
        return report(context, query, scope, zeros, null);
    }

    /** The report; with an interval also its downloads over time. */
    public DownloadsReport report(Context context, DownloadsQuery query, DSpaceObject scope, boolean zeros,
                                  DownloadsSeries.Interval interval)
        throws SQLException, SolrServerException, IOException {
        if (config.getBooleanProperty("usage-statistics.shardedByYear", false)) {
            log.warn("downloads report: usage-statistics.shardedByYear is on; only the current statistics core "
                + "is counted");
        }
        SolrClient solr = DSpaceServicesFactory.getInstance().getServiceManager()
            .getServiceByName("SolrStatisticsCore", SolrStatisticsCore.class).getSolr();
        if (solr == null) {
            throw new IOException("statistics core not available (solr-statistics.server)");
        }
        boolean filterBots = config.getBooleanProperty("solr-statistics.query.filter.isBot", true);
        ZoneId zone = zone();
        QueryResponse answer = solr.query(query.solrQuery(zone, filterBots, interval));
        List<DownloadsQuery.Count> counts = DownloadsQuery.counts(answer);
        List<DownloadsSeries.Bucket> series = interval == null ? null
            : DownloadsSeries.fromSolr(answer, query.start, query.end, interval, zone);
        LocalDate first = DownloadsQuery.first(solr.query(query.firstQuery(filterBots)), zone);

        String ui = config.getProperty("dspace.ui.url", "").replaceAll("/+$", "");
        Map<UUID, Item> items = new HashMap<>();
        List<DownloadsReport.Row> rows = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        for (DownloadsQuery.Count c : counts) {
            Item item = c.item() == null ? null : items.computeIfAbsent(c.item(), id -> find(context, id));
            Bitstream file = bitstreamService.find(context, c.bitstream());
            rows.add(row(context, ui, c.item(), item, c.bitstream(), file, c.downloads()));
            seen.add(c.bitstream());
            // the database objects are only read: keep the session small on large reports
            if (file != null) {
                context.uncacheEntity(file);
            }
        }
        if (zeros) {
            Iterator<Item> inScope = itemsOf(context, scope);
            while (inScope.hasNext()) {
                Item item = inScope.next();
                for (Bundle bundle : item.getBundles(Constants.CONTENT_BUNDLE_NAME)) {
                    for (Bitstream file : bundle.getBitstreams()) {
                        if (seen.add(file.getID())) {
                            rows.add(row(context, ui, item.getID(), item, file.getID(), file, 0));
                        }
                    }
                }
            }
        }
        DownloadsReport.Scope s = scope == null ? null : new DownloadsReport.Scope(scope.getID(), scope.getName(),
            typeName(scope));
        return new DownloadsReport(query.start, query.end, s, rows, series, first);
    }

    /** "community", "collection" or "item". */
    public static String typeName(DSpaceObject scope) {
        return switch (scope.getType()) {
            case Constants.COMMUNITY -> "community";
            case Constants.COLLECTION -> "collection";
            default -> "item";
        };
    }

    /**
     * The time zone of the report's days: the container's (TZ, Europe/Warsaw in
     * the stack), not the JVM default, which the REST webapp sets to UTC
     * (WebApplication); without a valid TZ the JVM default.
     */
    public static ZoneId zone() {
        String tz = System.getenv("TZ");
        if (tz != null && !tz.isBlank()) {
            try {
                return ZoneId.of(tz.trim().replaceFirst("^:", ""));
            } catch (DateTimeException e) {
                log.warn("downloads report: TZ={} is not a time zone; using {}", tz, ZoneId.systemDefault());
            }
        }
        return ZoneId.systemDefault();
    }

    private Item find(Context context, UUID id) {
        try {
            return itemService.find(context, id);
        } catch (SQLException e) {
            throw new IllegalStateException("downloads report: reading item " + id, e);
        }
    }

    private DownloadsReport.Row row(Context context, String ui, UUID itemId, Item item, UUID fileId, Bitstream file,
                                    long downloads) throws SQLException {
        boolean gone = file == null || file.isDeleted();
        Collection owning = item == null ? null : item.getOwningCollection();
        return new DownloadsReport.Row(itemId,
            item == null ? null : item.getHandle(),
            item == null ? null : item.getName(),
            item == null ? null : ui + "/items/" + item.getID(),
            owning == null ? null : owning.getName(),
            fileId,
            gone ? null : file.getName(),
            gone ? null : file.getFormatDescription(context),
            gone, downloads);
    }

    /**
     * The archived items of the scope: the whole repository, a collection, the
     * collections below a community, or the item itself.
     */
    private Iterator<Item> itemsOf(Context context, DSpaceObject scope) throws SQLException {
        if (scope == null) {
            return itemService.findAll(context);
        }
        if (scope instanceof Collection collection) {
            return itemService.findByCollection(context, collection);
        }
        if (scope instanceof Item item) {
            return List.of(item).iterator();
        }
        // a community: its collections and those of its subcommunities; an item mapped into several once
        Map<UUID, Item> items = new LinkedHashMap<>();
        for (Collection collection : communityService.getAllCollections(context, (Community) scope)) {
            Iterator<Item> it = itemService.findByCollection(context, collection);
            while (it.hasNext()) {
                Item item = it.next();
                items.putIfAbsent(item.getID(), item);
            }
        }
        return items.values().iterator();
    }
}
