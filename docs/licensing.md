# Licensing and provenance for AgentLedger 0.3.0

The original project files carry the [MIT License](../LICENSE) with the notice `Copyright (c) 2026 Yiğit Ege Özpamuk`. The requester confirmed that the prototype was created with ChatGPT and the subsequent work with Codex, both under their direction, and approved MIT licensing for the original material they have rights to. [OSI MIT text](https://opensource.org/license/mit)

## Provenance evidence

The available prototype is `agentledger-v0.1.zip`. Its 13 source, configuration, and fixture files have counterparts in the release tree. Two synthetic data files match byte for byte. Eleven counterparts were revised, including the original implementation, tests, and CI configuration. Neither the prototype archive nor the local checkout contains a Git history, an original license, or a contributor record. The provenance record therefore relies on the requester’s statement and file comparison. The requester reported no known use of another person’s private code. The notice applies to original AgentLedger material to the extent of the applicable rights.

OpenAI’s terms describe output rights between OpenAI and the user, subject to applicable law. This provenance review relies on the requester’s account of the project and the supplied materials. Copyright protection and third-party rights are governed by applicable law. [OpenAI Terms of Use](https://openai.com/policies/terms-of-use/#content) · [OpenAI Europe Terms of Use](https://openai.com/policies/eu-terms-of-use/#content)

## Third-party distribution review

The release scope is a source-only application archive and the separately packed dependency-free SDK. These artifacts contain source, original docs, synthetic fixtures and project metadata. The application and CI lockfiles reference packages that users install separately. No `node_modules`, third-party runtime archives, container images, copied upstream artwork, or remote font bundles are part of the reviewed distribution. The project references the public Mastra audit schema and uses its independently implemented accounting and storage code. [Third-party notices](../THIRD_PARTY_NOTICES.md) records the relevant packages and their separate terms. [Mastra audit schema](https://github.com/mastra-ai/mastra/blob/main/mastracode/factory/src/session/run-audit.ts)

| Inventory | Result |
| --- | --- |
| SDK | Zero declared runtime dependencies. The archive is checked against an allowlist of AgentLedger modules, TypeScript declarations, package metadata, the MIT license, and the README. |
| Application lock | 150 package entries. Declared licenses include MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, BlueOak-1.0.0, and a dual AFL-2.1 / BSD-3-Clause choice. The installed package metadata was checked against the lock. |
| Factory CI lock | 694 package entries, including 28 platform-optional entries excluded from the local install. Every entry has a declared license, including `limiter@1.1.5` whose installed package uses the legacy `licenses` field and includes an MIT license text. This tree is separate from application runtime and the SDK archive. |

No dependency license conflict was identified for those source-only contents. The MIT grant covers AgentLedger material the project has authority to license. Separately installed third-party components keep their own terms and notices. If a later distribution includes those components, preserve their required license texts and notices and record any license choice for dual-licensed material. Apache-licensed components and Blue Oak components have their own notice requirements. [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) · [Blue Oak Model License 1.0.0](https://blueoakcouncil.org/license/1.0.0)

## Activation record · 2026-12-14

- MIT selection and copyright notice: approved by the requester for their original material.
- Third-party compatibility: reviewed for the source-only and dependency-free SDK contents described above.
- Original material and contributions: requester confirmed the origin and authorized licensing of the material they hold rights to. The archive contained no separate chain-of-title record. The contents review found no identified third-party source files or assets copied into the release archives.
- Publication: the public GitHub beta was authorized subject to release checks. The npm packages are private.
