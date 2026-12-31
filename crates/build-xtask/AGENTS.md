# build-xtask

Runs repository architecture, dependency graph, header, and documentation hygiene checks. It refuses to depend on product or core crates or ship as a published package. Every check runs both as a fast unit test and through the binary entry point, using isolated temporary trees to prove violations fail.
