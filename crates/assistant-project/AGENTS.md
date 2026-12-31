# assistant-project

Provides bounded local folder browsing and read-only file previews within authorized project roots. It refuses to own project registration, file mutation, or tool dispatch. Physical host paths stay private and every access rechecks containment at use. Listing entries, previewing contents, and granting tools access remain separate operations that reject aliases and repository metadata.
