/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.statistics;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.apache.poi.common.usermodel.HyperlinkType;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.CreationHelper;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Hyperlink;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

/**
 * The file downloads report as a spreadsheet (docs/statistics.md#file-downloads): CSV for
 * Excel (UTF-8 with a byte order mark, ";" between fields, CRLF lines, as
 * Excel with Polish regional settings opens it by double-click) or XLSX.
 * Header in Polish or English.
 */
public final class DownloadsExport {

    private DownloadsExport() {
    }

    static final List<String> HEADER_PL =
        List.of("Tytuł pozycji", "Adres pozycji", "Kolekcja", "Plik", "Format", "Pobrania");
    static final List<String> HEADER_EN =
        List.of("Item title", "Item URL", "Collection", "File", "Format", "Downloads");

    static List<String> header(String lang) {
        return "pl".equals(lang) ? HEADER_PL : HEADER_EN;
    }

    /** "pobrania-2026-01-01_2026-12-31.csv" / "downloads-…". */
    public static String filename(DownloadsReport report, String lang, String extension) {
        return ("pl".equals(lang) ? "pobrania-" : "downloads-") + report.start + "_" + report.end + "." + extension;
    }

    /** The text of a file or item no longer in the repository. */
    static String deleted(String lang) {
        return "pl".equals(lang) ? "(usunięty)" : "(deleted)";
    }

    static List<String> cells(DownloadsReport.Row r, String lang) {
        return List.of(
            r.title() != null ? r.title() : deleted(lang),
            r.url() != null ? r.url() : "",
            r.collection() != null ? r.collection() : "",
            r.name() != null ? r.name() : (r.deleted() ? deleted(lang) : ""),
            r.format() != null ? r.format() : "");
    }

    /**
     * A text cell made safe from formula injection: a spreadsheet would run a
     * value starting with = + - @ (or a tab / carriage return before one) as a
     * formula, so it gets a leading apostrophe (OWASP CSV injection).
     */
    static String safe(String value) {
        if (!value.isEmpty() && "=+-@\t\r".indexOf(value.charAt(0)) >= 0) {
            return "'" + value;
        }
        return value;
    }

    static String csvField(String value) {
        String v = safe(value);
        if (v.indexOf(';') >= 0 || v.indexOf('"') >= 0 || v.indexOf('\n') >= 0 || v.indexOf('\r') >= 0) {
            return '"' + v.replace("\"", "\"\"") + '"';
        }
        return v;
    }

    public static byte[] csv(DownloadsReport report, String lang) {
        StringBuilder out = new StringBuilder("\uFEFF");
        out.append(String.join(";", header(lang).stream().map(DownloadsExport::csvField).toList())).append("\r\n");
        for (DownloadsReport.Row r : report.rows) {
            for (String c : cells(r, lang)) {
                out.append(csvField(c)).append(';');
            }
            out.append(r.downloads()).append("\r\n");
        }
        return out.toString().getBytes(StandardCharsets.UTF_8);
    }

    public static byte[] xlsx(DownloadsReport report, String lang) {
        try (XSSFWorkbook wb = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = wb.createSheet("pl".equals(lang) ? "Pobrania" : "Downloads");
            CreationHelper helper = wb.getCreationHelper();
            Font bold = wb.createFont();
            bold.setBold(true);
            CellStyle headerStyle = wb.createCellStyle();
            headerStyle.setFont(bold);
            Font linkFont = wb.createFont();
            linkFont.setUnderline(Font.U_SINGLE);
            linkFont.setColor(IndexedColors.BLUE.getIndex());
            CellStyle linkStyle = wb.createCellStyle();
            linkStyle.setFont(linkFont);

            List<String> header = header(lang);
            Row head = sheet.createRow(0);
            for (int i = 0; i < header.size(); i++) {
                var cell = head.createCell(i);
                cell.setCellValue(header.get(i));
                cell.setCellStyle(headerStyle);
            }
            int n = 1;
            for (DownloadsReport.Row r : report.rows) {
                Row row = sheet.createRow(n++);
                List<String> cells = cells(r, lang);
                for (int i = 0; i < cells.size(); i++) {
                    // a cell set as a string is text in XLSX, never a formula: no apostrophe needed
                    row.createCell(i).setCellValue(cells.get(i));
                }
                if (r.url() != null) {
                    Hyperlink link = helper.createHyperlink(HyperlinkType.URL);
                    link.setAddress(r.url());
                    row.getCell(1).setHyperlink(link);
                    row.getCell(1).setCellStyle(linkStyle);
                }
                row.createCell(5).setCellValue(r.downloads());
            }
            Row total = sheet.createRow(n);
            var label = total.createCell(0);
            label.setCellValue("pl".equals(lang) ? "Razem" : "Total");
            label.setCellStyle(headerStyle);
            var sum = total.createCell(5);
            sum.setCellValue(report.total());
            sum.setCellStyle(headerStyle);

            sheet.createFreezePane(0, 1);
            sheet.setAutoFilter(new CellRangeAddress(0, Math.max(0, n - 1), 0, header.size() - 1));
            // fixed widths (in 1/256 of a character): autoSizeColumn needs fonts the container may lack
            int[] widths = {60, 45, 35, 40, 18, 12};
            for (int i = 0; i < widths.length; i++) {
                sheet.setColumnWidth(i, widths[i] * 256);
            }
            if (report.series != null) {
                Sheet time = wb.createSheet("pl".equals(lang) ? "Pobrania w czasie" : "Downloads over time");
                Row th = time.createRow(0);
                String[] names = "pl".equals(lang) ? new String[] {"Od", "Pobrania"} : new String[] {"From", "Downloads"};
                for (int i = 0; i < names.length; i++) {
                    var cell = th.createCell(i);
                    cell.setCellValue(names[i]);
                    cell.setCellStyle(headerStyle);
                }
                CellStyle dateStyle = wb.createCellStyle();
                dateStyle.setDataFormat(helper.createDataFormat().getFormat("yyyy-mm-dd"));
                int t = 1;
                for (DownloadsSeries.Bucket b : report.series) {
                    Row row = time.createRow(t++);
                    var day = row.createCell(0);
                    day.setCellValue(b.start());
                    day.setCellStyle(dateStyle);
                    row.createCell(1).setCellValue(b.downloads());
                }
                time.createFreezePane(0, 1);
                time.setColumnWidth(0, 14 * 256);
                time.setColumnWidth(1, 12 * 256);
            }
            wb.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("downloads report: writing XLSX to memory failed", e);
        }
    }
}
