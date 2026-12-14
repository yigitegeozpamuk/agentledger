# Third-party notices

AgentLedger’s [MIT License](LICENSE) applies to original AgentLedger material. Third-party components retain the licenses and copyright notices supplied by their respective rightsholders.

The AgentLedger source archive includes package manifests and lockfiles. The source release candidate contains no copy of `node_modules`, provider binaries, container images, or third-party artwork. The SDK archive contains first-party modules, declarations, its README, and the MIT license. It has no bundled npm dependencies.

| Separately installed package | Role | Declared license |
| --- | --- | --- |
| `@mastra/core` | Local Mastra example and Factory integration test | Apache-2.0 |
| `@ai-sdk/openai` | Local Ollama example through its OpenAI-compatible interface | Apache-2.0 |
| `zod` | Mastra tool example | MIT |
| `typescript` | Development type checking | Apache-2.0 |
| `@mastra/factory`, `@mastra/libsql` | Isolated Factory integration test | Apache-2.0 |
| `hono`, `@hono/node-server` | Loopback HTTP harness for the Factory integration test | MIT |

The application and Factory integration lockfiles enumerate transitive dependencies. The separately installed test tree includes packages with upstream notice files such as `@mastra/connect`, `@e2b/dockerfile-utils`, and `playwright-core`. Keep those upstream files, and the applicable license texts and copyright notices, with any redistribution of the installed dependency tree. Packages with Blue Oak and dual-license declarations retain those terms. [Licensing and provenance record](docs/licensing.md) · [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) · [Blue Oak Model License 1.0.0](https://blueoakcouncil.org/license/1.0.0)

Mastra Factory and Ollama are referenced to describe interoperability. Their software and brand assets are outside the AgentLedger license. [Mastra Factory](https://github.com/mastra-ai/mastra/tree/main/mastracode/factory) · [Ollama](https://github.com/ollama/ollama)
