/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.mediafilter;

import org.dspace.app.mediafilter.TikaTextExtractionFilter;
import org.dspace.content.Bitstream;
import org.dspace.content.Item;
import org.dspace.core.Context;

/**
 * The upstream text extractor (Apache Tika, "Text Extractor" of
 * filter-media), which with {@code iplweb.text-extraction.public-only}
 * (TEXT_EXTRACTION_PUBLIC_ONLY in .env, off by default) extracts text only from
 * files an anonymous visitor may read ({@link AnonymousAccess}).
 * <p>
 * Why: the extracted text goes into the search index of the item, so anybody
 * who may see the item finds it by words of a file they may not open, and
 * search results quote that text (hit highlighting). Upstream extracts text
 * from every file (DSpace issues 11017, 13525).
 * <p>
 * A file that is not public is skipped before upstream checks whether its
 * text exists, so the check is repeated at every filter-media run: a file that
 * becomes public (an embargo that ends sends no event, an editor who changes
 * its access) gets its text at the next run. Text extracted earlier from a
 * file that is not public any more is removed by {@link DerivativeAccessSync}.
 * <p>
 * Installed in place of {@code org.dspace.app.mediafilter.TikaTextExtractionFilter}
 * in dspace.cfg (images/backend/Dockerfile).
 */
public class PublicOnlyTextExtractionFilter extends TikaTextExtractionFilter {

    @Override
    public boolean preProcessBitstream(Context c, Item item, Bitstream source, boolean verbose)
        throws Exception {
        if (AnonymousAccess.publicOnly() && !AnonymousAccess.canRead(c, item, source)) {
            System.out.println("SKIPPED: bitstream " + source.getID() + " (item: " + item.getHandle()
                + ") because it is not public (text is extracted from public files only,"
                + " TEXT_EXTRACTION_PUBLIC_ONLY)");
            return false;
        }
        return super.preProcessBitstream(c, item, source, verbose);
    }
}
