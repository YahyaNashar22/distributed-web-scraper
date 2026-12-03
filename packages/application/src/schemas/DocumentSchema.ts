import { z } from "zod";

export const ContentBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("heading"),
    level: z.number().int().min(1).max(6),
    text: z.string(),
  }),
  z.object({
    type: z.literal("paragraph"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("list"),
    ordered: z.boolean(),
    items: z.array(z.string()),
  }),
  z.object({
    type: z.literal("table"),
    headers: z.array(z.string()),
    rows: z.array(z.array(z.string())),
  }),
]);

export const DocumentSchema = z.object({
  title: z.string().trim().min(1),
  blocks: z.array(ContentBlockSchema).min(1),
  links: z.array(
    z.object({
      url: z.string().url(),
      text: z.string(),
    }),
  ),
  extractedFields: z.record(z.string(), z.unknown()),
});

export type ContentBlock = z.infer<typeof ContentBlockSchema>;
export type ExtractedDocument = z.infer<typeof DocumentSchema>;

// Example
// {
//   "title": "Aatrox",
//   "blocks": [
//     {
//       "type": "heading",
//       "level": 2,
//       "text": "Abilities"
//     },
//     {
//       "type": "paragraph",
//       "text": "The Darkin Blade is Aatrox's Q ability."
//     },
//     {
//       "type": "table",
//       "headers": ["Ability", "Key"],
//       "rows": [
//         ["The Darkin Blade", "Q"],
//         ["Infernal Chains", "W"]
//       ]
//     }
//   ],
//   "links": [],
//   "extractedFields": {
//     "champion": "Aatrox",
//     "role": "Fighter"
//   }
// }
