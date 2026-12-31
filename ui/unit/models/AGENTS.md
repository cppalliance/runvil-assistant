# models

Tests provider catalog caching, per-request token limits, per-turn tool-call limits, external server staging, and plugin inspection state machines in memory. It refuses to depend on live broker discovery or full window turn preflight. Catalog refreshes, model switches, and canceled dialogs preserve applied choices, while invalid numeric inputs keep the dialog open for correction.
