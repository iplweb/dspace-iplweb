// Renders every e-mail template of the image the way org.dspace.core.Email
// does (Velocity, string resource loader, secure introspection), and checks the
// Polish versions (<name>_pl, images/backend/overlay/dspace/config/emails/):
//
//   - every upstream template has a Polish twin and every twin an upstream
//     template;
//   - each renders without an error and sets a non-empty $subject that differs
//     from the English one;
//   - the English literals the Java code passes in ("New task available.",
//     the DOI actions) come out in Polish;
//   - with iplweb.handle.internal-only = true (HANDLE_INTERNAL_ONLY=1) the
//     templates that get the item's handle leave it out.
//
// Run in the image build (Dockerfile) with DSpace's own Velocity:
//   java -cp '/dspace/lib/*' EmailTemplatesTest.java /dspace/config/emails
// The structure (same parameters, same configuration keys) is checked without
// Java by tests/test_email_templates.py.

import java.io.IOException;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.TreeSet;
import java.util.stream.Stream;

import org.apache.velocity.Template;
import org.apache.velocity.VelocityContext;
import org.apache.velocity.app.VelocityEngine;
import org.apache.velocity.runtime.resource.loader.StringResourceLoader;
import org.apache.velocity.runtime.resource.util.StringResourceRepository;

public class EmailTemplatesTest {

    private static int failures = 0;

    private static void check(boolean ok, String message) {
        if (!ok) {
            failures++;
            System.err.println("FAIL: " + message);
        }
    }

    /** Subject and body of a template rendered with the given parameters. */
    static String[] render(Path file, List<Object> params) throws IOException {
        return render(file, params, Map.of());
    }

    /** As render, with extra configuration keys passed to the template. */
    static String[] render(Path file, List<Object> params, Map<String, String> extraConfig) throws IOException {
        // Upstream Utils.getSecureVelocityProperties, without DSpace's services.
        Properties p = new Properties();
        p.setProperty("resource.loaders", "string");
        p.setProperty("resource.loader.string.class", StringResourceLoader.class.getName());
        p.setProperty("resource.loader.string.repository.name", "emailtest");
        p.setProperty("resource.loader.string.repository.static", "false");
        p.setProperty("introspector.uberspect.class",
                "org.apache.velocity.util.introspection.SecureUberspector");
        p.setProperty("introspector.restrict.classes", "java.lang.Class,java.lang.Runtime,java.lang.System");
        p.setProperty("introspector.restrict.packages", "java.lang.reflect,java.io,java.nio");
        VelocityEngine engine = new VelocityEngine();
        engine.init(p);
        StringResourceRepository repo = (StringResourceRepository) engine.getApplicationAttribute("emailtest");
        // Email.getEmail reads the file as UTF-8, line by line.
        StringBuilder content = new StringBuilder();
        for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            content.append(line).append('\n');
        }
        repo.putStringResource(file.toString(), content.toString());
        Template template = engine.getTemplate(file.toString());

        Map<String, String> config = new HashMap<>();
        config.put("dspace.name", "Repozytorium Testowe");
        config.put("dspace.shortname", "DSpace");
        config.put("mail.helpdesk", "pomoc@example.org");
        config.put("mail.message.helpdesk.telephone", "+48 123 456 789");
        config.put("dspace.ui.url", "https://repo.example.org");
        config.putAll(extraConfig);
        VelocityContext ctx = new VelocityContext();
        ctx.put("config", config);
        ctx.put("params", Collections.unmodifiableList(params));
        StringWriter writer = new StringWriter();
        template.merge(ctx, writer);
        Object subject = ctx.get("subject");
        return new String[] {subject == null ? null : subject.toString(), writer.toString()};
    }

    static List<Object> params(String... values) {
        List<Object> list = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            list.add(i < values.length && values[i] != null ? values[i] : "P" + i);
        }
        return list;
    }

    public static void main(String[] args) throws IOException {
        Path dir = Path.of(args[0]);
        TreeSet<String> upstream = new TreeSet<>();
        TreeSet<String> polish = new TreeSet<>();
        try (Stream<Path> files = Files.list(dir)) {
            files.map(f -> f.getFileName().toString()).forEach(n -> {
                if (n.endsWith("_pl")) {
                    polish.add(n.substring(0, n.length() - 3));
                } else if (!n.startsWith(".") && !n.matches(".*_[a-z]{2}(_[A-Z]{2})?$")) {
                    // (a translation into another language, <name>_de, is neither)
                    upstream.add(n);
                }
            });
        }
        check(upstream.size() >= 30, "only " + upstream.size() + " upstream templates in " + dir);
        for (String name : upstream) {
            check(polish.contains(name), name + ": no Polish version " + name + "_pl");
        }
        for (String name : polish) {
            check(upstream.contains(name), name + "_pl: no upstream template " + name);
        }

        for (String name : upstream) {
            if (!polish.contains(name)) {
                continue;
            }
            try {
                String[] en = render(dir.resolve(name), params());
                String[] pl = render(dir.resolve(name + "_pl"), params());
                check(en[0] != null && !en[0].isBlank(), name + ": no subject");
                check(pl[0] != null && !pl[0].isBlank(), name + "_pl: no subject");
                check(pl[0] != null && !pl[0].equals(en[0]), name + "_pl: subject not translated: " + pl[0]);
                check(!pl[1].contains(" Team"), name + "_pl: English signature left: " + pl[1]);
                check(!pl[1].contains("$operation"), name + "_pl: unrendered reference: " + pl[1]);
            } catch (RuntimeException e) {
                check(false, name + ": " + e);
            }
        }

        // English literals passed by the Java code.
        String[] task = render(dir.resolve("submit_task_pl"), params(null, null, null, "New task available."));
        check(task[1].contains("Czeka nowe zadanie.") && !task[1].contains("New task"),
                "submit_task_pl: \"New task available.\" not translated: " + task[1]);
        String[] other = render(dir.resolve("submit_task_pl"), params(null, null, null, "Inny opis"));
        check(other[1].contains("Inny opis"), "submit_task_pl: another description is not shown: " + other[1]);
        String[][] doi = {
            {"Register", "rejestracja"}, {"Reserve", "rezerwacja"}, {"Update", "aktualizacja metadanych"},
            {"Something", "Something"},
        };
        for (String[] d : doi) {
            String[] r = render(dir.resolve("doi_maintenance_error_pl"), params(d[0]));
            check(r[0].contains("(" + d[1] + ")") && r[1].contains("„" + d[1] + "”"),
                    "doi_maintenance_error_pl: " + d[0] + " not shown as " + d[1] + ": " + r[0] + "\n" + r[1]);
        }
        String[] help = render(dir.resolve("register_pl"), params("https://example.org/register/t"));
        check(help[1].contains("pomoc@example.org") && help[1].contains("+48 123 456 789")
                && help[1].contains("https://example.org/register/t") && help[0].startsWith("Repozytorium Testowe: "),
                "register_pl: link, helpdesk or phone missing: " + help[0] + "\n" + help[1]);

        // Handles internal only (iplweb.handle.internal-only, docs/handle-server.md):
        // the handle DSpace passes is shown by default and left out when the key is "true".
        String handle = "https://repo.example.org/handle/123456789/42";
        String[][] withHandle = {
            {"submit_archive_pl", "2"}, {"request_item.granted_pl", "1"}, {"request_item.granted_token_pl", "1"},
            {"request_item.rejected_pl", "1"}, {"request_item.author_pl", "3"},
        };
        for (String[] t : withHandle) {
            String[] values = new String[Integer.parseInt(t[1]) + 1];
            values[values.length - 1] = handle;
            String[] shown = render(dir.resolve(t[0]), params(values));
            check(shown[1].contains(handle), t[0] + ": handle not shown by default: " + shown[1]);
            for (String off : new String[] {"false", ""}) {
                String[] still = render(dir.resolve(t[0]), params(values), Map.of("iplweb.handle.internal-only", off));
                check(still[1].contains(handle), t[0] + ": handle not shown with internal-only=" + off + ": " + still[1]);
            }
            String[] hidden = render(dir.resolve(t[0]), params(values), Map.of("iplweb.handle.internal-only", "true"));
            check(!hidden[1].contains(handle) && !hidden[1].contains("123456789"),
                    t[0] + ": handle shown with internal-only=true: " + hidden[1]);
            check(!hidden[1].contains("$") && !hidden[1].contains("#if") && !hidden[1].contains("#end"),
                    t[0] + ": unrendered Velocity with internal-only=true: " + hidden[1]);
        }
        String[] archived = render(dir.resolve("submit_archive_pl"), params(null, null, handle),
                Map.of("iplweb.handle.internal-only", "true"));
        check(archived[1].contains("https://repo.example.org") && !archived[1].contains("identyfikator"),
                "submit_archive_pl: no repository address with internal-only=true: " + archived[1]);
        String[] author = render(dir.resolve("request_item.author_pl"), params(null, null, null, handle, "Tytuł"),
                Map.of("iplweb.handle.internal-only", "true"));
        check(author[1].contains("„Tytuł”, który"), "request_item.author_pl: title sentence broken: " + author[1]);

        if (failures > 0) {
            System.err.println(failures + " failure(s)");
            System.exit(1);
        }
        System.out.println("e-mail templates: " + upstream.size() + " upstream, " + polish.size()
                + " Polish, all render");
    }
}
