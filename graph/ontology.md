# League Archive ontology

Track 1: GraphRAG. Defined before extraction code. The graph describes what the saved pages say; it does not infer recommended builds or current game balance.

## Nodes

| Type     | Properties  | Identity                                                                                              |
| -------- | ----------- | ----------------------------------------------------------------------------------------------------- |
| Champion | name        | Normalized champion name; explicit aliases may join English and Spanish mentions                      |
| Ability  | name, owner | Normalized owner plus ability name; abilities with the same name on different champions stay separate |
| Item     | name, scope | Normalized name plus game variant; numeric item IDs from detail URLs distinguish variants             |
| Stat     | name        | Normalized stat name; a small reviewed bilingual vocabulary joins equivalent labels                   |
| Role     | name        | Reviewed role vocabulary, including Spanish labels                                                    |
| Region   | name        | Normalized region name                                                                                |
| Mechanic | name        | Normalized mechanic name, such as shielding or healing                                                |

Names use Unicode normalization, case folding, collapsed whitespace and punctuation removal. Original mentions remain aliases. Fuzzy matching and model-proposed identity keys are not used. An unknown item variant is kept separate from an explicitly identified variant. Patch, language and numeric values belong to evidence, not a single mutable node property, so conflicting sources remain distinguishable.

## Edges

| Type        | Allowed source | Allowed target | Properties                                               |
| ----------- | -------------- | -------------- | -------------------------------------------------------- |
| HAS_ABILITY | Champion       | Ability        | slot, when stated                                        |
| HAS_ROLE    | Champion       | Role           | none                                                     |
| BUILDS_FROM | Item           | Item           | quantity, when stated                                    |
| GRANTS_STAT | Item           | Stat           | value, when stated                                       |
| HAS_EFFECT  | Item, Ability  | Mechanic       | none                                                     |
| FROM_REGION | Champion       | Region         | none                                                     |
| RELATED_TO  | Champion       | Champion       | relationship, such as brother or rival; must be explicit |

These are the only relation names extraction accepts. A model response with an unknown type, incompatible endpoints, unknown properties or a supporting span absent from the chunk is rejected and recorded as a failed job.

## Evidence and updates

Every node and edge has evidence containing chunk ID, page ID, document version, source URL and a verbatim supporting span. Selector fields already collected in Phase 1 supply names, costs, roles and statistics when available; the model extracts relationships from the remaining text. A missing fact stays missing.

Graph extraction focuses on concrete champion and item entries identified by their detail URL or item selector fields. General reference articles remain available to vector/keyword retrieval. Every indexed chunk gets an extraction job; chunks without an ontology subject, historical patch sections, navigation/reference material and facts already supplied by selectors do not need another model call. This policy avoids interpreting an obsolete recipe or a general explanation as a current fact about a particular entity.

When a page changes, its old version immediately stops participating in retrieval. Index replacement removes its old graph evidence atomically and deletes unsupported edges and nodes. Other pages' evidence survives. Repeated delivery cannot duplicate evidence. Graph traversal is bounded, cycle-safe and limited to current evidence within the selected source filter. Answer retrieval follows outgoing edges; the explorer can show both directions. This keeps a shared statistic or role from turning into an unrelated answer branch.

For example, an item can connect to a component through BUILDS_FROM, and that component to a statistic through GRANTS_STAT. Those two supported steps answer a question that needs both pages. Champion relationships can similarly lead to another champion's region or role. The returned subgraph includes the evidence used; it is not a separate source of uncited facts.

The evaluation must audit 20 real alias merges and compare hybrid RAG with GraphRAG on the same questions. A merge is counted only when two distinct observed mentions resolve to one identity; repeated identical strings are not an alias-merge audit.
