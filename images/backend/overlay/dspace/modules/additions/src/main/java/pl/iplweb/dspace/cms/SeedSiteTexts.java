/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.cms;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import org.apache.commons.lang3.StringUtils;
import org.dspace.authorize.AuthorizeException;
import org.dspace.content.Item;
import org.dspace.content.MetadataValue;
import org.dspace.content.Site;
import org.dspace.content.factory.ContentServiceFactory;
import org.dspace.content.service.SiteService;
import org.dspace.core.Context;
import org.dspace.services.ConfigurationService;
import org.dspace.services.factory.DSpaceServicesFactory;

/**
 * Copies the initial texts from the site/ directory into the Site metadata
 * that administrators edit in the UI ("Edit CMS metadata"), so the editor
 * shows the text that is actually in use instead of an empty box.
 * <p>
 * Fields and their sources, per UI language ({@code webui.supported.locales},
 * else {@code default.locale}):
 * <ul>
 * <li>{@code dspace.cms.privacy-statement}: {@code texts/privacy.<lang>.html}</li>
 * <li>{@code dc.rights} (end user agreement): {@code texts/end-user-agreement.<lang>.html}</li>
 * <li>{@code dspace.cms.deposit-license}: {@code license/default_<lang>.license}, else
 *     {@code license/default.license}, else the same names in {@code [dspace]/config}</li>
 * </ul>
 * Each field+language is copied at most once: the copy is recorded in
 * {@code dspace.cms.seeded} (values {@code <field>:<lang>}), so a text an
 * administrator deliberately deleted stays deleted after a restart. A
 * field+language that already has a value is only recorded, not changed. A
 * language without its own file is left alone (and not recorded, so adding
 * the file later still seeds it); the UI then shows the default language's
 * text. With {@code --force}, every field+language that has a source file is
 * overwritten with it.
 * <p>
 * Run with {@code dspace dsrun pl.iplweb.dspace.cms.SeedSiteTexts [--site DIR] [--force]}.
 */
public final class SeedSiteTexts {

    static final String MARKER_SCHEMA = "dspace";
    static final String MARKER_ELEMENT = "cms";
    static final String MARKER_QUALIFIER = "seeded";

    private static final String LOG_PREFIX = "site-texts: ";

    /** A Site field and how to find its text in site/. */
    private enum Field {
        PRIVACY("dspace", "cms", "privacy-statement"),
        END_USER_AGREEMENT("dc", "rights", null),
        DEPOSIT_LICENSE("dspace", "cms", "deposit-license");

        final String schema;
        final String element;
        final String qualifier;

        Field(String schema, String element, String qualifier) {
            this.schema = schema;
            this.element = element;
            this.qualifier = qualifier;
        }

        String key() {
            return schema + "." + element + (qualifier == null ? "" : "." + qualifier);
        }
    }

    private final Path siteDir;
    private final Path configDir;
    private final boolean force;

    private SeedSiteTexts(Path siteDir, Path configDir, boolean force) {
        this.siteDir = siteDir;
        this.configDir = configDir;
        this.force = force;
    }

    public static void main(String[] args) throws SQLException, AuthorizeException, IOException {
        String site = "/site";
        boolean force = false;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--force":
                    force = true;
                    break;
                case "--site":
                    if (i + 1 >= args.length) {
                        usage();
                    }
                    site = args[++i];
                    break;
                default:
                    usage();
            }
        }
        ConfigurationService config = DSpaceServicesFactory.getInstance().getConfigurationService();
        Path configDir = Paths.get(config.getProperty("dspace.dir"), "config");
        new SeedSiteTexts(Paths.get(site), configDir, force).run(languages(config));
    }

    private static void usage() {
        System.err.println("usage: dspace dsrun " + SeedSiteTexts.class.getName() + " [--site DIR] [--force]");
        System.exit(2);
    }

    /** The UI languages, as the UI writes them in the metadata ("pl", "en", ...). */
    static List<String> languages(ConfigurationService config) {
        Set<String> result = new LinkedHashSet<>();
        for (String locale : config.getArrayProperty("webui.supported.locales")) {
            if (StringUtils.isNotBlank(locale)) {
                result.add(locale.trim());
            }
        }
        if (result.isEmpty()) {
            result.add(StringUtils.defaultIfBlank(config.getProperty("default.locale"), "en").trim());
        }
        return new ArrayList<>(result);
    }

    private void run(List<String> languages) throws SQLException, AuthorizeException, IOException {
        Context context = new Context();
        try {
            context.turnOffAuthorisationSystem();
            SiteService siteService = ContentServiceFactory.getInstance().getSiteService();
            Site site = siteService.findSite(context);
            if (site == null) {
                log("no Site object yet, nothing to do");
                return;
            }
            boolean changed = false;
            for (Field field : Field.values()) {
                for (String lang : languages) {
                    changed |= seed(context, siteService, site, field, lang);
                }
            }
            if (changed) {
                siteService.update(context, site);
            } else {
                log("nothing to copy (languages " + String.join(", ", languages) + ")");
            }
            context.restoreAuthSystemState();
            context.complete();
        } finally {
            if (context.isValid()) {
                context.abort();
            }
        }
    }

    /** Seeds one field+language; returns whether the Site was changed. */
    private boolean seed(Context context, SiteService siteService, Site site, Field field, String lang)
        throws SQLException, IOException {
        String marker = field.key() + ":" + lang;
        boolean seeded = siteService.getMetadata(site, MARKER_SCHEMA, MARKER_ELEMENT, MARKER_QUALIFIER, Item.ANY)
                                    .stream().anyMatch(v -> marker.equals(v.getValue()));
        List<MetadataValue> all = siteService.getMetadata(site, field.schema, field.element, field.qualifier,
                                                          Item.ANY);
        List<MetadataValue> inLanguage = new ArrayList<>();
        for (MetadataValue value : all) {
            if (value.getLanguage() != null && value.getLanguage().equalsIgnoreCase(lang)) {
                inLanguage.add(value);
            }
        }
        String fromSite = sourceText(field, lang);

        if (force) {
            if (fromSite == null) {
                log(marker + ": no file in site/, left as is");
                return false;
            }
            siteService.removeMetadataValues(context, site, inLanguage);
            siteService.addMetadata(context, site, field.schema, field.element, field.qualifier, lang, fromSite);
            if (!seeded) {
                addMarker(context, siteService, site, marker);
            }
            log(marker + ": replaced with the text from site/");
            return true;
        }

        if (seeded) {
            return false;
        }
        if (!inLanguage.isEmpty()) {
            addMarker(context, siteService, site, marker);
            log(marker + ": already set in the UI, kept");
            return true;
        }
        // A value without a language (set before languages were used) is what
        // readers see now: copy that rather than the file.
        String text = all.stream()
                         .filter(v -> StringUtils.isBlank(v.getLanguage()) && StringUtils.isNotBlank(v.getValue()))
                         .map(MetadataValue::getValue)
                         .findFirst().orElse(fromSite);
        if (text == null) {
            log(marker + ": no file in site/, not seeded");
            return false;
        }
        siteService.addMetadata(context, site, field.schema, field.element, field.qualifier, lang, text);
        addMarker(context, siteService, site, marker);
        log(marker + ": initial text copied" + (text.equals(fromSite) ? " from site/" : " from the value without a language"));
        return true;
    }

    private static void addMarker(Context context, SiteService siteService, Site site, String marker)
        throws SQLException {
        siteService.addMetadata(context, site, MARKER_SCHEMA, MARKER_ELEMENT, MARKER_QUALIFIER, null, marker);
    }

    /** The text in effect for a field+language according to the files, or null. */
    private String sourceText(Field field, String lang) throws IOException {
        switch (field) {
            case PRIVACY:
                return read(siteDir.resolve("texts").resolve("privacy." + lang + ".html"));
            case END_USER_AGREEMENT:
                return read(siteDir.resolve("texts").resolve("end-user-agreement." + lang + ".html"));
            case DEPOSIT_LICENSE:
                String language = Locale.forLanguageTag(lang.replace('_', '-')).getLanguage();
                for (Path dir : List.of(siteDir.resolve("license"), configDir)) {
                    for (String name : List.of("default_" + lang + ".license", "default_" + language + ".license",
                                               "default.license")) {
                        String text = read(dir.resolve(name));
                        if (text != null) {
                            return text;
                        }
                    }
                }
                return null;
            default:
                throw new IllegalArgumentException(field.name());
        }
    }

    /** The file's content without surrounding blank lines, or null when missing or blank. */
    private static String read(Path file) throws IOException {
        if (!Files.isRegularFile(file)) {
            return null;
        }
        String text = Files.readString(file, StandardCharsets.UTF_8).strip();
        return text.isEmpty() ? null : text;
    }

    private static void log(String message) {
        System.out.println(LOG_PREFIX + message);
    }
}
