/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 */
package pl.iplweb.dspace.authority;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;
import org.dspace.content.authority.Choice;
import org.dspace.content.authority.ChoiceAuthority;
import org.dspace.content.authority.Choices;
import org.dspace.services.ConfigurationService;
import org.dspace.services.factory.DSpaceServicesFactory;

/**
 * The descriptors of the National Library of Poland (DBN) suggested in the
 * submission form, best match first ({@link DbnIndex}).
 * <p>
 * Configured by apply-site.sh with {@code SUBJECT_DBN=true}
 * (docs/site.md#descriptors-of-the-national-library-dbn):
 * <pre>
 * plugin.named.org.dspace.content.authority.ChoiceAuthority = \
 *     pl.iplweb.dspace.authority.DbnAuthority = dbn
 * iplweb.dbn.file = ${dspace.dir}/config/dbn/dbn.tsv   (the default)
 * </pre>
 * and named in the form: {@code <vocabulary closed="true">dbn</vocabulary>}
 * on dc.subject.dbn. The value stored is the heading, without an authority key
 * (as with the vocabulary of the subject keywords), so search, facets and
 * harvesters see a plain dc.subject.*. The file is read on first use and again
 * when it changes. Public, like DSpace's own vocabularies: anonymous visitors
 * may look the descriptors up.
 */
public class DbnAuthority implements ChoiceAuthority {

    private static final Logger log = LogManager.getLogger(DbnAuthority.class);

    private static volatile DbnIndex shared;
    private static volatile String sharedFile;
    private static volatile long sharedStamp;

    private String pluginInstanceName;

    @Override
    public Choices getMatches(String text, int start, int limit, String locale) {
        DbnIndex index = index();
        if (index == null) {
            return new Choices(Choices.CF_UNSET);
        }
        int from = Math.max(0, start);
        DbnIndex.Page page = index.search(text, from, limit);
        if (page.entries.isEmpty()) {
            return new Choices(Choices.CF_NOTFOUND);
        }
        return new Choices(choices(page.entries), from, page.total, Choices.CF_AMBIGUOUS,
            page.total > from + page.entries.size());
    }

    @Override
    public Choices getBestMatch(String text, String locale) {
        DbnIndex index = index();
        DbnIndex.Entry e = index == null ? null : index.byHeading(text);
        if (e == null) {
            return new Choices(Choices.CF_NOTFOUND);
        }
        return new Choices(choices(List.of(e)), 0, 1, Choices.CF_ACCEPTED, false);
    }

    @Override
    public String getLabel(String key, String locale) {
        DbnIndex index = index();
        DbnIndex.Entry e = index == null ? null : index.byId(key);
        return e == null ? key : e.heading;
    }

    @Override
    public Choice getChoice(String authKey, String locale) {
        DbnIndex index = index();
        DbnIndex.Entry e = index == null ? null : index.byId(authKey);
        return e == null ? null : choices(List.of(e))[0];
    }

    @Override
    public boolean isPublic() {
        return true;
    }

    @Override
    public boolean storeAuthorityInMetadata() {
        return false;
    }

    @Override
    public String getPluginInstanceName() {
        return pluginInstanceName;
    }

    @Override
    public void setPluginInstanceName(String name) {
        this.pluginInstanceName = name;
    }

    private static Choice[] choices(List<DbnIndex.Entry> entries) {
        Choice[] out = new Choice[entries.size()];
        for (int i = 0; i < out.length; i++) {
            DbnIndex.Entry e = entries.get(i);
            Map<String, String> extras = new HashMap<>();
            if (!e.note().isEmpty()) {
                extras.put("note", e.note());
            }
            out[i] = new Choice(e.id, e.heading, e.heading, extras);
        }
        return out;
    }

    /** The index of the configured file, (re)read when it is new or has changed; null if it cannot be read. */
    static DbnIndex index() {
        ConfigurationService cfg = DSpaceServicesFactory.getInstance().getConfigurationService();
        String file = cfg.getProperty("iplweb.dbn.file",
            cfg.getProperty("dspace.dir") + File.separator + "config" + File.separator + "dbn" + File.separator
                + "dbn.tsv");
        long stamp = new File(file).lastModified();
        if (shared == null || !file.equals(sharedFile) || stamp != sharedStamp) {
            synchronized (DbnAuthority.class) {
                if (shared == null || !file.equals(sharedFile) || stamp != sharedStamp) {
                    try {
                        long t = System.nanoTime();
                        shared = DbnIndex.load(Path.of(file));
                        log.info("DBN descriptors: {} from {} in {} ms", shared.size(), file,
                            (System.nanoTime() - t) / 1_000_000);
                    } catch (IOException e) {
                        log.error("DBN descriptors: cannot read {}", file, e);
                        shared = null;
                    }
                    sharedFile = file;
                    sharedStamp = stamp;
                }
            }
        }
        return shared;
    }
}
