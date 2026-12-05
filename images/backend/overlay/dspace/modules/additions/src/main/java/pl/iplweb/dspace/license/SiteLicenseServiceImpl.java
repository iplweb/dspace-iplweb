/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.license;

import java.sql.SQLException;
import java.util.List;
import java.util.Locale;

import jakarta.servlet.http.HttpServletRequest;
import org.apache.commons.lang3.StringUtils;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.dspace.content.Item;
import org.dspace.content.MetadataValue;
import org.dspace.content.Site;
import org.dspace.content.factory.ContentServiceFactory;
import org.dspace.content.service.SiteService;
import org.dspace.core.Context;
import org.dspace.core.I18nUtil;
import org.dspace.core.LicenseServiceImpl;
import org.dspace.services.factory.DSpaceServicesFactory;
import org.dspace.services.model.Request;
import org.dspace.web.ContextUtil;

/**
 * Default deposit licence that administrators edit in the UI.
 * <p>
 * The site-wide default licence (used for collections without their own
 * licence) is taken from the Site object's {@code dspace.cms.deposit-license}
 * metadata ("Edit CMS metadata" in the UI), one value per language: the value
 * in the language of the current request, else the one without a language,
 * else the one in {@code default.locale} (the default UI language), else the
 * English one, else the first. Without any value
 * it falls back to the upstream behaviour: {@code config/default_<lang>.license}
 * or {@code config/default.license} (the stack fills these from site/license/).
 * <p>
 * Read on every call, so an edit takes effect immediately.
 */
public class SiteLicenseServiceImpl extends LicenseServiceImpl {

    private static final Logger log = LogManager.getLogger(SiteLicenseServiceImpl.class);

    public static final String SCHEMA = "dspace";
    public static final String ELEMENT = "cms";
    public static final String QUALIFIER = "deposit-license";

    protected SiteLicenseServiceImpl() {
        super();
    }

    @Override
    public String getDefaultSubmissionLicense() {
        String fromSite = siteLicense();
        if (StringUtils.isNotBlank(fromSite)) {
            return fromSite;
        }
        return super.getDefaultSubmissionLicense();
    }

    /**
     * The licence from the Site metadata, or null when none is set.
     */
    protected String siteLicense() {
        Context context = requestContext();
        boolean ownContext = context == null;
        if (ownContext) {
            context = new Context(Context.Mode.READ_ONLY);
        }
        try {
            SiteService siteService = ContentServiceFactory.getInstance().getSiteService();
            Site site = siteService.findSite(context);
            if (site == null) {
                return null;
            }
            List<MetadataValue> values = siteService.getMetadata(site, SCHEMA, ELEMENT, QUALIFIER, Item.ANY);
            Locale locale = context.getCurrentLocale();
            String language = locale != null ? locale.getLanguage() : null;
            String defaultLanguage = I18nUtil.getDefaultLocale().getLanguage();
            MetadataValue chosen = pick(values, language);
            if (chosen == null) {
                chosen = values.stream()
                               .filter(v -> StringUtils.isBlank(v.getLanguage()) && hasText(v))
                               .findFirst().orElse(null);
            }
            if (chosen == null) {
                chosen = pick(values, defaultLanguage);
            }
            if (chosen == null) {
                chosen = pick(values, "en");
            }
            if (chosen == null) {
                chosen = values.stream().filter(SiteLicenseServiceImpl::hasText).findFirst().orElse(null);
            }
            return chosen != null ? chosen.getValue() : null;
        } catch (SQLException e) {
            log.error("Cannot read the deposit licence from the Site metadata, using the licence file", e);
            return null;
        } finally {
            if (ownContext && context.isValid()) {
                context.abort();
            }
        }
    }

    private static boolean hasText(MetadataValue value) {
        return StringUtils.isNotBlank(value.getValue());
    }

    private static MetadataValue pick(List<MetadataValue> values, String language) {
        if (StringUtils.isBlank(language)) {
            return null;
        }
        String lang = language.toLowerCase(Locale.ROOT);
        return values.stream()
                     .filter(v -> hasText(v) && v.getLanguage() != null)
                     .filter(v -> {
                         String l = v.getLanguage().toLowerCase(Locale.ROOT);
                         return l.equals(lang) || l.startsWith(lang + "_") || l.startsWith(lang + "-");
                     })
                     .findFirst().orElse(null);
    }

    /**
     * The context of the current REST request, or null outside a request (CLI).
     */
    private static Context requestContext() {
        Request request = DSpaceServicesFactory.getInstance().getRequestService().getCurrentRequest();
        if (request == null) {
            return null;
        }
        HttpServletRequest httpRequest = request.getHttpServletRequest();
        return httpRequest != null ? ContextUtil.obtainContext(httpRequest) : null;
    }
}
