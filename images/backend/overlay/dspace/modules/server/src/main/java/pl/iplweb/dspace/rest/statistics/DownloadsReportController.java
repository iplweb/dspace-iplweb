/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.rest.statistics;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.solr.client.solrj.SolrServerException;
import org.dspace.app.rest.utils.ContextUtil;
import org.dspace.content.DSpaceObject;
import org.dspace.core.Context;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import pl.iplweb.dspace.statistics.DownloadsExport;
import pl.iplweb.dspace.statistics.DownloadsQuery;
import pl.iplweb.dspace.statistics.DownloadsReport;
import pl.iplweb.dspace.statistics.DownloadsReportService;
import pl.iplweb.dspace.statistics.DownloadsSeries;

/**
 * GET /api/iplweb/statistics/downloads: file downloads in a period, for site
 * administrators (docs/statistics.md#file-downloads). Parameters: startDate, endDate
 * (YYYY-MM-DD, whole days in the time zone TZ of the container; default 1 January of
 * this year to today), scope (a community, collection or item), zero=true (also
 * files without downloads), interval=day|week|month|year (also downloads over
 * time: "series" in JSON, a second sheet in XLSX), format=json|csv|xlsx,
 * lang=pl|en (header and file name of CSV and XLSX; default from Accept-Language).
 * <p>
 * Anonymous: 401, not an administrator: 403 (DSpace's own error answers);
 * bad parameters: 400, unknown scope: 404, both with a JSON message.
 */
@RestController
@RequestMapping("/api/iplweb/statistics/downloads")
public class DownloadsReportController {

    private static final MediaType XLSX =
        MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    private static final MediaType CSV = new MediaType("text", "csv", StandardCharsets.UTF_8);

    private final DownloadsReportService service = new DownloadsReportService();

    @PreAuthorize("hasAuthority('ADMIN')")
    @GetMapping
    public ResponseEntity<byte[]> downloads(HttpServletRequest request,
                                            @RequestParam(required = false) String startDate,
                                            @RequestParam(required = false) String endDate,
                                            @RequestParam(required = false) String scope,
                                            @RequestParam(required = false) String zero,
                                            @RequestParam(required = false) String interval,
                                            @RequestParam(required = false) String format,
                                            @RequestParam(required = false) String lang)
        throws SQLException, SolrServerException, IOException {
        Context context = ContextUtil.obtainContext(request);
        String fmt = format == null || format.isBlank() ? "json" : format.trim().toLowerCase(Locale.ROOT);
        if (!fmt.equals("json") && !fmt.equals("csv") && !fmt.equals("xlsx")) {
            return error(HttpStatus.BAD_REQUEST, "format must be json, csv or xlsx");
        }
        String language = language(lang, request);
        if (language == null) {
            return error(HttpStatus.BAD_REQUEST, "lang must be pl or en");
        }
        DownloadsSeries.Interval every = null;
        if (interval != null && !interval.isBlank()) {
            every = DownloadsSeries.Interval.of(interval);
            if (every == null) {
                return error(HttpStatus.BAD_REQUEST, "interval must be day, week, month or year");
            }
        }
        LocalDate today = LocalDate.now(DownloadsReportService.zone());
        DownloadsQuery query;
        DSpaceObject scopeObject = null;
        try {
            LocalDate start = DownloadsQuery.date(startDate, today.withDayOfYear(1), "startDate");
            LocalDate end = DownloadsQuery.date(endDate, today, "endDate");
            UUID scopeId = null;
            String scopeType = null;
            if (scope != null && !scope.isBlank()) {
                try {
                    scopeId = UUID.fromString(scope.trim());
                } catch (IllegalArgumentException e) {
                    return error(HttpStatus.BAD_REQUEST, "scope is not a UUID: " + scope);
                }
                scopeObject = service.scope(context, scopeId);
                if (scopeObject == null) {
                    return error(HttpStatus.NOT_FOUND, "no community, collection or item " + scopeId);
                }
                scopeType = DownloadsReportService.typeName(scopeObject);
            }
            query = new DownloadsQuery(start, end, scopeType, scopeId);
            if (every != null) {
                DownloadsSeries.validate(start, end, every);
            }
        } catch (IllegalArgumentException e) {
            return error(HttpStatus.BAD_REQUEST, e.getMessage());
        }

        DownloadsReport report = service.report(context, query, scopeObject, "true".equalsIgnoreCase(zero), every);
        HttpHeaders headers = new HttpHeaders();
        headers.setCacheControl("no-store");
        if (fmt.equals("json")) {
            headers.setContentType(MediaType.APPLICATION_JSON);
            return new ResponseEntity<>(report.json().getBytes(StandardCharsets.UTF_8), headers, HttpStatus.OK);
        }
        headers.setContentType(fmt.equals("csv") ? CSV : XLSX);
        headers.setContentDisposition(ContentDisposition.attachment()
            .filename(DownloadsExport.filename(report, language, fmt)).build());
        byte[] body = fmt.equals("csv") ? DownloadsExport.csv(report, language) : DownloadsExport.xlsx(report, language);
        return new ResponseEntity<>(body, headers, HttpStatus.OK);
    }

    /** pl or en from the parameter; without it from Accept-Language (pl when Polish comes first), else en. */
    static String language(String lang, HttpServletRequest request) {
        if (lang != null && !lang.isBlank()) {
            String l = lang.trim().toLowerCase(Locale.ROOT);
            return l.equals("pl") || l.equals("en") ? l : null;
        }
        String accept = request.getHeader(HttpHeaders.ACCEPT_LANGUAGE);
        if (accept != null) {
            try {
                for (Locale.LanguageRange range : Locale.LanguageRange.parse(accept)) {
                    String l = range.getRange().toLowerCase(Locale.ROOT);
                    if (l.startsWith("pl")) {
                        return "pl";
                    }
                    if (l.startsWith("en")) {
                        return "en";
                    }
                }
            } catch (IllegalArgumentException e) {
                return "en"; // malformed Accept-Language: the default
            }
        }
        return "en";
    }

    private static ResponseEntity<byte[]> error(HttpStatus status, String message) throws IOException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", status.value());
        body.put("error", status.getReasonPhrase());
        body.put("message", message);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return new ResponseEntity<>(new ObjectMapper().writeValueAsBytes(body), headers, status);
    }
}
