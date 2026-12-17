/*
 * dspace-iplweb (https://github.com/iplweb/dspace-iplweb), BSD-3-Clause.
 *
 * Unit tests of keeping hidden news from visitors (docs/news.md#storage): the
 * value check of the start-time move (overlay/.../pl/iplweb/dspace/cms/MoveHiddenNews)
 * and the configuration that hides the field. Run in the image build on the
 * installed DSpace, with the JDK's single-file launcher (no test framework):
 *
 *   java -cp '/dspace/lib/*' HiddenNewsTest.java /dspace/config
 *
 * A failed check stops the build. What the REST API returns to a visitor and
 * to an administrator is checked on a running stack (docs/news.md#storage).
 */

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

public class HiddenNewsTest {

    private static int checks;

    public static void main(String[] args) throws Exception {
        values();
        config(Path.of(args[0]));
        System.out.println("HiddenNewsTest: " + checks + " checks passed");
    }

    static void check(boolean ok, String what) {
        checks++;
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    static boolean isHiddenItem(String value) throws Exception {
        var m = Class.forName("pl.iplweb.dspace.cms.MoveHiddenNews").getDeclaredMethod("isHiddenItem", String.class);
        m.setAccessible(true);
        return (boolean) m.invoke(null, value);
    }

    static void values() throws Exception {
        check(isHiddenItem("{\"id\":\"a\",\"title\":\"T\",\"hidden\":true,\"slug\":\"t\"}"), "hidden item");
        check(isHiddenItem("{\"id\":\"a\",\"hidden\":true,\"unlisted\":true}"), "hidden and unlisted");
        check(!isHiddenItem("{\"id\":\"a\",\"title\":\"T\",\"hidden\":false,\"slug\":\"t\"}"), "shown item");
        check(!isHiddenItem("{\"id\":\"a\",\"unlisted\":true}"), "unlisted item stays public");
        check(!isHiddenItem("{\"id\":\"a\",\"hidden\":\"true\"}"), "only the boolean counts (as in the UIs)");
        check(!isHiddenItem("{\"id\":\"a\"}"), "no hidden key");
        check(!isHiddenItem("[{\"hidden\":true}]"), "not an object");
        check(!isHiddenItem("not json, \"hidden\":true"), "not JSON");
        check(!isHiddenItem(""), "empty");
        check(!isHiddenItem(null), "null");
    }

    static void config(Path configDir) throws Exception {
        List<String> cfg = Files.readAllLines(configDir.resolve("dspace.cfg"));
        check(cfg.contains("metadata.hide.dspace.cms.news-hidden = true"),
            "dspace.cfg: dspace.cms.news-hidden hidden from all but administrators");
        check(cfg.stream().noneMatch(l -> l.trim().startsWith("metadata.publicField")),
            "dspace.cfg: no metadata.publicField (it would override metadata.hide)");
        String registry = Files.readString(configDir.resolve("registries").resolve("iplweb-cms-types.xml"));
        check(registry.contains("<qualifier>news-hidden</qualifier>"), "registry: dspace.cms.news-hidden");
    }
}
