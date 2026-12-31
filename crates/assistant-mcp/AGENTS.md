# assistant-mcp

Connects the external tool server selected for a turn and seeds isolated vaults for test fixtures. It refuses to own wire transport, credential storage, or catalog caching. Listing local settings reads saved configuration without starting servers. Invocation aborts whenever server configuration changes after discovery, including changes made during user review.
