/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.authority;

import java.time.Duration;
import java.util.List;
import java.util.Objects;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.dspace.content.authority.Choice;
import org.dspace.content.authority.ChoiceAuthority;
import org.dspace.content.authority.Choices;
import org.dspace.services.ConfigurationService;
import org.dspace.services.factory.DSpaceServicesFactory;

/**
 * Authors (and editors) suggested in the submission form from the BPP
 * bibliography and the ORCID registry ({@link AuthorSuggester}).
 * <p>
 * Configured by apply-site.sh from {@code AUTHOR_SUGGEST} (docs/configuration.md#author-suggestions-bpp-and-orcid):
 * <pre>
 * plugin.named.org.dspace.content.authority.ChoiceAuthority = \
 *     pl.iplweb.dspace.authority.BppOrcidAuthorAuthority = IplwebAuthor
 * choices.plugin.dc.contributor.author = IplwebAuthor
 * choices.presentation.dc.contributor.author = suggest
 * iplweb.author-suggest.bpp.url = https://bpp.example.edu.pl
 * iplweb.author-suggest.bpp.employees-only = true
 * iplweb.author-suggest.orcid = true
 * iplweb.author-suggest.orcid.client-id (else env AUTHOR_SUGGEST_ORCID_CLIENT_ID)
 * iplweb.author-suggest.orcid.client-secret (else env AUTHOR_SUGGEST_ORCID_CLIENT_SECRET)
 * iplweb.author-suggest.orcid.token-url, .api-url, .max, iplweb.author-suggest.timeout (seconds)
 * </pre>
 * The vocabulary is open: a name that is not suggested is stored as typed,
 * without a key. No automatic keys: {@link #getBestMatch} finds nothing, so a
 * name added without a key (an import, the REST API, a batch edit) stays
 * without one and no lookup runs then — a namesake must not get someone
 * else's key.
 */
public class BppOrcidAuthorAuthority implements ChoiceAuthority {

    private static final Logger log = LogManager.getLogger(BppOrcidAuthorAuthority.class);
    private static final String PREFIX = "iplweb.author-suggest.";

    private static volatile AuthorSuggester shared;
    private static volatile String sharedKey;

    private String pluginInstanceName;

    @Override
    public Choices getMatches(String text, int start, int limit, String locale) {
        int from = Math.max(0, start);
        List<AuthorSuggester.Suggestion> all = suggester().suggest(text, limit > 0 ? from + limit : 0);
        List<AuthorSuggester.Suggestion> page = from >= all.size() ? List.of() : all.subList(from, all.size());
        Choice[] choices = new Choice[page.size()];
        for (int i = 0; i < choices.length; i++) {
            AuthorSuggester.Suggestion s = page.get(i);
            choices[i] = new Choice(s.authority, s.label, s.value, new java.util.HashMap<>(s.extras),
                s.extras.get("source"));
        }
        if (choices.length == 0) {
            return new Choices(Choices.CF_NOTFOUND);
        }
        return new Choices(choices, from, from + choices.length, Choices.CF_AMBIGUOUS, false);
    }

    @Override
    public Choices getBestMatch(String text, String locale) {
        return new Choices(Choices.CF_UNSET);
    }

    @Override
    public String getLabel(String key, String locale) {
        return suggester().label(key);
    }

    @Override
    public String getPluginInstanceName() {
        return pluginInstanceName;
    }

    @Override
    public void setPluginInstanceName(String name) {
        this.pluginInstanceName = name;
    }

    /** One suggester (with its caches) for the settings in force; a changed configuration makes a new one. */
    static AuthorSuggester suggester() {
        ConfigurationService cfg = DSpaceServicesFactory.getInstance().getConfigurationService();
        AuthorSuggester.Settings settings = new AuthorSuggester.Settings()
            .bppUrl(cfg.getProperty(PREFIX + "bpp.url", ""))
            .employeesOnly(cfg.getBooleanProperty(PREFIX + "bpp.employees-only", true))
            .orcidMax(cfg.getIntProperty(PREFIX + "orcid.max", 5))
            .timeout(Duration.ofSeconds(Math.max(1, cfg.getIntProperty(PREFIX + "timeout", 4))))
            .orcidUrls(cfg.getProperty(PREFIX + "orcid.token-url", "https://orcid.org/oauth/token"),
                cfg.getProperty(PREFIX + "orcid.api-url", "https://pub.orcid.org/v3.0"));
        if (cfg.getBooleanProperty(PREFIX + "orcid", false)) {
            settings.orcid(setting(cfg, "orcid.client-id", "AUTHOR_SUGGEST_ORCID_CLIENT_ID"),
                setting(cfg, "orcid.client-secret", "AUTHOR_SUGGEST_ORCID_CLIENT_SECRET"));
        }
        String key = settings.describe() + "|" + settings.orcidClientId + "|"
            + Objects.hashCode(settings.orcidClientSecret) + "|" + settings.orcidMax + "|" + settings.timeout;
        AuthorSuggester current = shared;
        if (current == null || !key.equals(sharedKey)) {
            synchronized (BppOrcidAuthorAuthority.class) {
                if (shared == null || !key.equals(sharedKey)) {
                    log.info("Author suggestions: {}", settings.describe());
                    if (cfg.getBooleanProperty(PREFIX + "orcid", false) && !settings.orcid()) {
                        log.warn("Author suggestions: ORCID is on but AUTHOR_SUGGEST_ORCID_CLIENT_ID and"
                            + " AUTHOR_SUGGEST_ORCID_CLIENT_SECRET are not both set, so only BPP is asked");
                    }
                    shared = new AuthorSuggester(settings);
                    sharedKey = key;
                }
                current = shared;
            }
        }
        return current;
    }

    private static String setting(ConfigurationService cfg, String name, String env) {
        String v = cfg.getProperty(PREFIX + name, "");
        if (v == null || v.isBlank()) {
            v = System.getenv(env);
        }
        return v == null ? "" : v.trim();
    }
}
