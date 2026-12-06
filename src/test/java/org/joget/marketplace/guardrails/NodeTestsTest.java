package org.joget.marketplace.guardrails;

import static org.junit.Assert.assertEquals;
import static org.junit.Assume.assumeTrue;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/**
 * Runs the JavaScript tests (rules, messages, the Configure form) as part of mvn test, so a stale generated file or a
 * rule change cannot be packaged unnoticed. Skipped when node is not installed.
 */
public class NodeTestsTest {

    @Test
    public void javaScriptTestsPass() throws Exception {
        File base = new File(System.getProperty("basedir", "."));
        File dir = new File(base, "src/test/js");
        String[] names = dir.list((d, n) -> n.endsWith(".test.js"));
        assumeTrue("no JavaScript tests found", names != null && names.length > 0);
        List<String> command = new ArrayList<String>();
        command.add("node");
        command.add("--test");
        for (String n : names) {
            command.add("src/test/js/" + n);
        }
        Process p;
        try {
            p = new ProcessBuilder(command).directory(base).redirectErrorStream(true).start();
        } catch (java.io.IOException e) {
            assumeTrue("node is not installed", false);
            return;
        }
        String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        int code = p.waitFor();
        assertEquals(out.length() > 4000 ? out.substring(out.length() - 4000) : out, 0, code);
    }
}
