#!/bin/bash
# Error reporting to Sentry/GlitchTip (docs/error-reporting.md), wired into the
# upstream source tree before the Maven build. Each step checks the text it
# expects and fails the build if upstream changed.
#
#   dspace/modules/additions/pom.xml  io.sentry:sentry-log4j2 (with the Sentry
#                                     SDK) and log4j's plugin annotation
#                                     processor for our IplwebSentry appender
#   dspace/config/log4j2-container.xml (REST API) and log4j2-cli.xml (dspace
#                                     CLI, Cronicle jobs): the appender, on the
#                                     org.dspace and root loggers
#
# The appender does nothing without SENTRY_DSN_BACKEND / SENTRY_DSN.
# Usage: patch-error-reporting.sh <DSpace source dir> <sentry-java version>
set -euo pipefail

src="${1:?usage: patch-error-reporting.sh <source dir> <sentry version>}"
sentry_version="${2:?sentry-java version}"
mark='dspace-iplweb: error reporting'

expect() {  # expect <file> <whole line, regular expression> <count>
    local n
    n=$(grep -cE -- "^$2\$" "$1" || true)
    if [ "$n" != "$3" ]; then
        echo "patch-error-reporting: $1: expected $3 line(s) with '$2', found $n" >&2
        exit 1
    fi
}

pom="$src/dspace/modules/additions/pom.xml"
expect "$pom" '   </dependencies>' 1
expect "$pom" '      <plugins>' 1
sed -i "s|^   </dependencies>\$|\
      <!-- $mark (docs/error-reporting.md) -->\\
      <dependency>\\
         <groupId>io.sentry</groupId>\\
         <artifactId>sentry-log4j2</artifactId>\\
         <version>$sentry_version</version>\\
      </dependency>\\
   </dependencies>|" "$pom"
# The parent sets annotationProcessorPaths (Error Prone), which turns off the
# discovery of log4j's processor: add it, so the IplwebSentry plugin is listed
# in the jar's Log4j2Plugins.dat.
sed -i "s|^      <plugins>\$|\
      <plugins>\\
         <!-- $mark: log4j plugin descriptor of pl.iplweb.dspace.sentry.IplwebSentryAppender -->\\
         <plugin>\\
            <groupId>org.apache.maven.plugins</groupId>\\
            <artifactId>maven-compiler-plugin</artifactId>\\
            <configuration>\\
               <annotationProcessorPaths combine.children=\"append\">\\
                  <path>\\
                     <groupId>org.apache.logging.log4j</groupId>\\
                     <artifactId>log4j-core</artifactId>\\
                     <version>\${log4j.version}</version>\\
                  </path>\\
               </annotationProcessorPaths>\\
               <compilerArgs combine.children=\"append\">\\
                  <arg>-Alog4j.graalvm.groupId=org.dspace.modules</arg>\\
                  <arg>-Alog4j.graalvm.artifactId=additions</arg>\\
               </compilerArgs>\\
            </configuration>\\
         </plugin>|" "$pom"
expect "$pom" ' *<artifactId>sentry-log4j2</artifactId>' 1
expect "$pom" " *<!-- $mark: log4j plugin descriptor .*" 1

for xml in log4j2-container.xml log4j2-cli.xml; do
    f="$src/dspace/config/$xml"
    expect "$f" '    </Appenders>' 1
    expect "$f" " *<AppenderRef ref='A1'/>" 2
    sed -i "s|^    </Appenders>\$|\
        <!-- $mark (docs/error-reporting.md): ERROR events become reports,\\
             INFO and up breadcrumbs; nothing is sent without SENTRY_DSN_BACKEND/SENTRY_DSN -->\\
        <Appender name='Sentry' type='IplwebSentry'\\
                  minimumEventLevel='ERROR' minimumBreadcrumbLevel='INFO'/>\\
    </Appenders>|" "$f"
    sed -i "s|^\\( *\\)<AppenderRef ref='A1'/>\$|&\\n\\1<AppenderRef ref='Sentry'/>|" "$f"
    expect "$f" " *<AppenderRef ref='Sentry'/>" 2
    expect "$f" " *<Appender name='Sentry' type='IplwebSentry'" 1
done
echo "patch-error-reporting: additions pom, log4j2-container.xml, log4j2-cli.xml patched (sentry-java $sentry_version)"
