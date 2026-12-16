/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.mediafilter;

import java.io.IOException;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import javax.sql.DataSource;

import org.dspace.app.mediafilter.FormatFilter;
import org.dspace.authorize.AuthorizeException;
import org.dspace.authorize.ResourcePolicy;
import org.dspace.authorize.factory.AuthorizeServiceFactory;
import org.dspace.authorize.service.AuthorizeService;
import org.dspace.content.Bitstream;
import org.dspace.content.Bundle;
import org.dspace.content.Item;
import org.dspace.content.factory.ContentServiceFactory;
import org.dspace.content.service.BundleService;
import org.dspace.content.service.ItemService;
import org.dspace.core.Constants;
import org.dspace.core.Context;
import org.dspace.core.factory.CoreServiceFactory;
import org.dspace.discovery.IndexingService;
import org.dspace.discovery.SearchServiceException;
import org.dspace.discovery.indexobject.IndexableItem;
import org.dspace.eperson.Group;
import org.dspace.eperson.factory.EPersonServiceFactory;
import org.dspace.services.ConfigurationService;
import org.dspace.services.factory.DSpaceServicesFactory;

/**
 * Makes the files filter-media derived from a file follow that file's access
 * after an editor changes it (upstream leaves them as they were when they were
 * made: DSpace issues 11017, 13525):
 * <ul>
 * <li>extracted text (TEXT bundle) of a file anonymous visitors may not read
 *     ({@link AnonymousAccess}) is removed, whatever the access of the text
 *     itself, and the item is reindexed, so the search index no longer holds
 *     it (nor quotes it in hit highlighting). Only with
 *     {@code iplweb.text-extraction.public-only} (TEXT_EXTRACTION_PUBLIC_ONLY,
 *     off by default); when the
 *     file becomes public again, the next filter-media extracts it again
 *     ({@link PublicOnlyTextExtractionFilter});</li>
 * <li>a derivative filter-media made (thumbnail, preview; also text when it is
 *     kept) gets the same policies as its file, as filter-media gives it when
 *     it makes it: hidden with the file, public again with it. Derivatives in
 *     {@code core.authorization.restricted-bundle} (administrators only) and
 *     those of filters in {@code filter.org.dspace.app.mediafilter.publicPermission}
 *     (always public) are left as filter-media leaves them.</li>
 * </ul>
 * A derivative is a file of the item in the bundle of an enabled filter
 * ({@code filter.plugins}) named as that filter names its output
 * ({@code <file>.jpg}, {@code <file>.txt}, ...) and written by filter-media
 * (dc.source "Written by FormatFilter ..."). Anything else, such as a cover
 * uploaded by hand into THUMBNAIL, is never touched.
 * <p>
 * Incremental: one SQL query picks the items where something may be out of
 * step (a derivative whose READ policies differ from its file's, or text of a
 * file with no READ for Anonymous); only those are loaded and checked with
 * DSpace's services, which make the changes. A run with nothing to do is that
 * one query. {@code --all} checks every archived item instead.
 * <p>
 * Run with {@code dspace dsrun pl.iplweb.dspace.mediafilter.DerivativeAccessSync
 * [--dry-run] [--all] [--verbose]} (Cronicle task "derivative-access").
 */
public final class DerivativeAccessSync {

    static final String PREFIX = "derivative-access: ";
    /** dc.source filter-media writes on every file it makes. */
    static final String GENERATED_SOURCE_PREFIX = "Written by FormatFilter ";
    static final String TEXT_BUNDLE = "TEXT";
    static final String ORIGINAL_BUNDLE = Constants.CONTENT_BUNDLE_NAME;

    private final Context context;
    private final boolean dryRun;
    private final boolean verbose;
    private final boolean publicOnly;
    private final List<FormatFilter> filters;
    private final Set<String> restrictedBundles;
    private final Set<String> publicFilterClasses;

    private final ItemService itemService = ContentServiceFactory.getInstance().getItemService();
    private final BundleService bundleService = ContentServiceFactory.getInstance().getBundleService();
    private final AuthorizeService authorizeService = AuthorizeServiceFactory.getInstance().getAuthorizeService();

    private int textRemoved;
    private int policiesCopied;

    DerivativeAccessSync(Context context, boolean dryRun, boolean verbose) {
        ConfigurationService config = DSpaceServicesFactory.getInstance().getConfigurationService();
        this.context = context;
        this.dryRun = dryRun;
        this.verbose = verbose;
        this.publicOnly = AnonymousAccess.publicOnly();
        this.filters = enabledFilters(config);
        this.restrictedBundles = new LinkedHashSet<>(Arrays.asList(config.getArrayProperty(
            "core.authorization.restricted-bundle", Constants.DEFAULT_RESTRICTED_BUNDLES)));
        this.publicFilterClasses = new LinkedHashSet<>(Arrays.asList(config.getArrayProperty(
            "filter.org.dspace.app.mediafilter.publicPermission")));
    }

    public static void main(String[] args) throws Exception {
        boolean dryRun = false;
        boolean all = false;
        boolean verbose = false;
        for (String arg : args) {
            switch (arg) {
                case "-n", "--dry-run" -> dryRun = true;
                case "-a", "--all" -> all = true;
                case "-v", "--verbose" -> verbose = true;
                case "-h", "--help" -> {
                    System.out.println("Usage: dspace dsrun " + DerivativeAccessSync.class.getName()
                        + " [--dry-run] [--all] [--verbose]");
                    return;
                }
                default -> {
                    System.err.println(PREFIX + "unknown argument: " + arg);
                    System.exit(2);
                }
            }
        }
        Context context = new Context();
        try {
            context.turnOffAuthorisationSystem();
            DerivativeAccessSync sync = new DerivativeAccessSync(context, dryRun, verbose);
            sync.run(all);
            context.complete();
        } finally {
            if (context.isValid()) {
                context.abort();
            }
        }
    }

    void run(boolean all) throws SQLException, AuthorizeException, SearchServiceException, IOException {
        System.out.println(PREFIX + (dryRun ? "dry run, nothing is changed; " : "")
            + "text of files that are not public is " + (publicOnly ? "removed" : "kept")
            + " (TEXT_EXTRACTION_PUBLIC_ONLY=" + publicOnly + ")");
        int checked = 0;
        int changed = 0;
        if (all) {
            Iterator<Item> items = itemService.findAll(context);
            List<UUID> ids = new ArrayList<>();
            while (items.hasNext()) {
                ids.add(items.next().getID());
            }
            System.out.println(PREFIX + "checking all " + ids.size() + " archived items");
            for (UUID id : ids) {
                checked++;
                changed += processItem(id) ? 1 : 0;
            }
        } else {
            List<UUID> ids = candidates();
            System.out.println(PREFIX + ids.size() + " item(s) with derivatives out of step with their file");
            for (UUID id : ids) {
                checked++;
                changed += processItem(id) ? 1 : 0;
            }
        }
        System.out.println(PREFIX + "done: " + checked + " item(s) checked, " + changed + " changed ("
            + textRemoved + " text file(s) removed, " + policiesCopied + " derivative(s) given the access"
            + " of their file)" + (dryRun ? " [dry run]" : ""));
    }

    /** Checks one item; true when something was (or, in a dry run, would be) changed. */
    boolean processItem(UUID id) throws SQLException, AuthorizeException, SearchServiceException, IOException {
        Item item = itemService.find(context, id);
        if (item == null) {
            return false;
        }
        String label = item.getHandle() != null ? item.getHandle() : item.getID().toString();
        boolean changed = false;
        for (Bundle original : itemService.getBundles(item, ORIGINAL_BUNDLE)) {
            for (Bitstream source : new ArrayList<>(original.getBitstreams())) {
                if (source.getName() == null) {
                    continue;
                }
                Boolean sourcePublic = null;
                for (FormatFilter filter : filters) {
                    String derivedName = filter.getFilteredName(source.getName());
                    for (Bundle bundle : itemService.getBundles(item, filter.getBundleName())) {
                        for (Bitstream derived : new ArrayList<>(bundle.getBitstreams())) {
                            if (!isDerivative(derived.getName(), derived.getSource(), derivedName)) {
                                continue;
                            }
                            if (TEXT_BUNDLE.equals(filter.getBundleName()) && publicOnly) {
                                if (sourcePublic == null) {
                                    sourcePublic = AnonymousAccess.canRead(context, item, source);
                                }
                                if (!sourcePublic) {
                                    System.out.println(PREFIX + "item " + label + ": removed text '"
                                        + derived.getName() + "' (" + filter.getBundleName()
                                        + "): its file '" + source.getName() + "' is not public");
                                    if (!dryRun) {
                                        bundleService.removeBitstream(context, bundle, derived);
                                    }
                                    textRemoved++;
                                    changed = true;
                                    continue;
                                }
                            }
                            if (restrictedBundles.contains(bundle.getName())
                                || publicFilterClasses.contains(filter.getClass().getSimpleName())) {
                                continue;
                            }
                            Set<String> sourceReads = readPolicies(source);
                            Set<String> derivedReads = readPolicies(derived);
                            if (!sourceReads.equals(derivedReads)) {
                                System.out.println(PREFIX + "item " + label + ": " + bundle.getName() + " '"
                                    + derived.getName() + "' given the access of its file '" + source.getName()
                                    + "' (read: " + describe(sourceReads) + "; was: " + describe(derivedReads)
                                    + ")");
                                if (!dryRun) {
                                    authorizeService.replaceAllPolicies(context, source, derived);
                                }
                                policiesCopied++;
                                changed = true;
                            } else if (verbose) {
                                System.out.println(PREFIX + "item " + label + ": " + bundle.getName() + " '"
                                    + derived.getName() + "' already has the access of its file");
                            }
                        }
                    }
                }
            }
        }
        if (changed && !dryRun) {
            context.commit();
            // The commit ends the Hibernate session: the item loaded above is
            // detached now, and uncaching it would walk its bundles' lazy
            // collections (LazyInitializationException). Load it again.
            item = itemService.find(context, id);
            // Reindex now: a changed policy sends no event of its own.
            IndexingService indexer = DSpaceServicesFactory.getInstance().getServiceManager()
                .getServiceByName(IndexingService.class.getName(), IndexingService.class);
            indexer.indexContent(context, new IndexableItem(item), true, true);
        }
        if (item != null) {
            context.uncacheEntity(item);
        }
        return changed;
    }

    /**
     * Whether a bitstream named {@code name} with dc.source {@code source} is
     * the derivative a filter names {@code derivedName}: same name and made by
     * filter-media (not uploaded by hand).
     */
    static boolean isDerivative(String name, String source, String derivedName) {
        return name != null && derivedName != null && name.trim().equals(derivedName.trim())
            && source != null && source.startsWith(GENERATED_SOURCE_PREFIX);
    }

    /** One string per READ policy: group, e-person, start and end date. */
    Set<String> readPolicies(Bitstream bitstream) throws SQLException {
        Set<String> reads = new TreeSet<>();
        for (ResourcePolicy rp : authorizeService.getPoliciesActionFilter(context, bitstream, Constants.READ)) {
            reads.add(policyKey(rp.getGroup() != null ? rp.getGroup().getName() : null,
                rp.getEPerson() != null ? rp.getEPerson().getID().toString() : null,
                rp.getStartDate(), rp.getEndDate()));
        }
        return reads;
    }

    static String policyKey(String group, String eperson, LocalDate start, LocalDate end) {
        return (group != null ? "group " + group : "")
            + (eperson != null ? "eperson " + eperson : "")
            + (start != null ? " from " + start : "")
            + (end != null ? " until " + end : "");
    }

    static String describe(Set<String> reads) {
        return reads.isEmpty() ? "administrators only" : String.join(", ", reads);
    }

    private static List<FormatFilter> enabledFilters(ConfigurationService config) {
        List<FormatFilter> filters = new ArrayList<>();
        for (String name : config.getArrayProperty("filter.plugins")) {
            Object plugin = CoreServiceFactory.getInstance().getPluginService()
                .getNamedPlugin(FormatFilter.class, name);
            if (plugin instanceof FormatFilter filter) {
                filters.add(filter);
            } else {
                System.err.println(PREFIX + "filter.plugins: no FormatFilter named '" + name + "', skipped");
            }
        }
        return filters;
    }

    /**
     * Archived items where a derivative written by filter-media may be out of
     * step with its file: READ policies that differ (outside the restricted
     * bundles), or text of a file (or item) without READ for Anonymous valid
     * today. A superset: groups that contain Anonymous are not followed here,
     * {@link #processItem} decides with DSpace's own checks.
     */
    List<UUID> candidates() throws SQLException {
        Group anonymous = EPersonServiceFactory.getInstance().getGroupService()
            .findByName(context, Group.ANONYMOUS);
        DataSource dataSource = DSpaceServicesFactory.getInstance().getServiceManager()
            .getServiceByName("dataSource", DataSource.class);
        Objects.requireNonNull(dataSource, "no dataSource bean");
        List<UUID> ids = new ArrayList<>();
        try (Connection connection = dataSource.getConnection();
             PreparedStatement query = connection.prepareStatement(CANDIDATES_SQL)) {
            query.setObject(1, anonymous.getID());
            query.setBoolean(2, publicOnly);
            query.setArray(3, connection.createArrayOf("text", restrictedBundles.toArray()));
            try (ResultSet rows = query.executeQuery()) {
                while (rows.next()) {
                    ids.add(rows.getObject(1, UUID.class));
                }
            }
        }
        return ids;
    }

    static final String CANDIDATES_SQL = """
        WITH params AS (SELECT CAST(? AS uuid) AS anonymous, CAST(? AS boolean) AS public_only,
                               CAST(? AS text[]) AS restricted),
        field AS (
            SELECT mf.metadata_field_id AS id, mf.element
            FROM metadatafieldregistry mf
            JOIN metadataschemaregistry ms ON ms.metadata_schema_id = mf.metadata_schema_id
            WHERE ms.short_id = 'dc' AND mf.element IN ('title', 'source') AND mf.qualifier IS NULL),
        files AS (
            SELECT i.uuid AS item_id, bundle_name.text_value AS bundle, b.uuid AS bitstream_id,
                   file_name.text_value AS name, file_source.text_value AS source
            FROM item i
            JOIN item2bundle i2b ON i2b.item_id = i.uuid
            JOIN metadatavalue bundle_name ON bundle_name.dspace_object_id = i2b.bundle_id
                AND bundle_name.metadata_field_id = (SELECT id FROM field WHERE element = 'title')
            JOIN bundle2bitstream b2b ON b2b.bundle_id = i2b.bundle_id
            JOIN bitstream b ON b.uuid = b2b.bitstream_id AND NOT b.deleted
            JOIN metadatavalue file_name ON file_name.dspace_object_id = b.uuid
                AND file_name.metadata_field_id = (SELECT id FROM field WHERE element = 'title')
            LEFT JOIN metadatavalue file_source ON file_source.dspace_object_id = b.uuid
                AND file_source.metadata_field_id = (SELECT id FROM field WHERE element = 'source')
            WHERE i.in_archive),
        pairs AS (
            SELECT s.item_id, s.bitstream_id AS source_id, d.bitstream_id AS derived_id, d.bundle
            FROM files s
            JOIN files d ON d.item_id = s.item_id AND d.bundle <> 'ORIGINAL'
                AND d.source LIKE 'Written by FormatFilter %'
                AND starts_with(d.name, s.name || '.')
            WHERE s.bundle = 'ORIGINAL'),
        read_policy AS (
            SELECT rp.dspace_object,
                   coalesce(rp.epersongroup_id::text, '-') || '|' || coalesce(rp.eperson_id::text, '-')
                   || '|' || coalesce(rp.start_date::text, '-') || '|' || coalesce(rp.end_date::text, '-') AS rp_key
            FROM resourcepolicy rp
            WHERE rp.action_id = 0
              AND rp.dspace_object IN (SELECT source_id FROM pairs UNION SELECT derived_id FROM pairs)),
        reads AS (
            SELECT dspace_object, string_agg(DISTINCT rp_key, ',' ORDER BY rp_key) AS sig
            FROM read_policy
            GROUP BY dspace_object)
        SELECT DISTINCT p.item_id
        FROM pairs p
        CROSS JOIN params
        LEFT JOIN reads source_reads ON source_reads.dspace_object = p.source_id
        LEFT JOIN reads derived_reads ON derived_reads.dspace_object = p.derived_id
        WHERE (params.public_only AND p.bundle = 'TEXT' AND NOT (
                  EXISTS (SELECT 1 FROM resourcepolicy rp WHERE rp.dspace_object = p.source_id
                          AND rp.action_id = 0 AND rp.epersongroup_id = params.anonymous
                          AND (rp.start_date IS NULL OR rp.start_date <= current_date)
                          AND (rp.end_date IS NULL OR rp.end_date >= current_date))
                  AND EXISTS (SELECT 1 FROM resourcepolicy rp WHERE rp.dspace_object = p.item_id
                          AND rp.action_id = 0 AND rp.epersongroup_id = params.anonymous
                          AND (rp.start_date IS NULL OR rp.start_date <= current_date)
                          AND (rp.end_date IS NULL OR rp.end_date >= current_date))))
           OR (NOT p.bundle = ANY (params.restricted)
               AND source_reads.sig IS DISTINCT FROM derived_reads.sig)
        """;
}
