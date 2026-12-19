# PowerPoint generation improvement plan

## Objective

Improve the existing OpenChat PowerPoint generator rather than replacing it with a
demo. Preserve its editable PowerPoint output and existing export/API behavior.

## Findings from the current implementation

- `pptx_design.py` already renders editable charts, tables, and native PowerPoint
  shapes across a broad set of layouts and themes.
- Automatic layout selection uses only a small subset of those renderers; timelines
  and process diagrams generally require explicit layout metadata.
- A theme is selected from explicit metadata or a legacy palette; otherwise every
  deck uses the same default theme.
- Wikimedia results include a license label and creator, but the search accepts
  any non-empty label and drops the license URL.
- Existing quality checks estimate text fit and geometry. This environment has no
  PowerPoint or LibreOffice executable, so true slide rendering cannot be verified
  here.

## Work items and acceptance criteria

| ID | Work | Acceptance criteria |
| --- | --- | --- |
| REQ-01 | Infer layout from slide structure and semantics | Explicit layout metadata wins; ordered steps select a process layout, dated content selects a timeline, and concise labeled collections can select an infographic. Existing chart/table/quote behavior remains intact. |
| REQ-02 | Infer a suitable visual theme | An explicit theme remains authoritative when there is no legacy palette; a supplied legacy palette retains its existing precedence. Otherwise a deterministic topic classifier can choose from existing themes, with the current default retained for ambiguous topics. |
| REQ-03 | Preserve usable image-license information | Wikimedia search accepts only supported public-domain, CC0, CC BY, or CC BY-SA URLs; exports retain creator, source, license label, and clickable license URL. |
| REQ-04 | Keep output editable and regression-tested | Generated PPTX reopens with native chart/shape objects; focused tests and the existing Python suite pass. |
| REQ-05 | Be honest about visual QA | Structural checks are reported separately from visual rendering. No claim of rendered QA is made when no rendering engine is installed. |
| REQ-06 | Improve uploaded presentations | Preserve their editable content while applying consistent theme/typography and safe geometry/text repairs; full semantic re-composition is outside this verified change. |

## Implementation sequence

1. Add a small, isolated content-intelligence module and regression tests.
2. Wire deterministic theme/layout inference into the existing parser and builder,
   correcting explicit timeline metadata to use the timeline renderer.
3. Filter Wikimedia assets by supported license, retain license URLs, and expose
   them in image source notes.
4. Generate representative editable PPTX files in memory, reopen and inspect them,
   then run all existing Python tests.

## Constraint

The local environment lacks Microsoft PowerPoint and LibreOffice. The generator's
structural audit can be run, but actual rendered-slide inspection and visual
correction cannot be verified in this environment without a compatible renderer.

## Status

- Implemented REQ-01 through REQ-04 and added regression coverage.
- REQ-06 remains partial: the existing-deck restyler preserves native charts and
  applies conservative theme/typography and bounds repairs, but does not infer a
  new per-slide composition. Re-layout of arbitrary PowerPoint shapes, SmartArt,
  chart labels, and image crops cannot be safely verified without a real renderer.
- The existing-deck restyler continues to preserve native charts; its current
  redesign is conservative (theme/typography and bounds repair), not a full
  slide-by-slide re-composition.
- REQ-05 is only partially verifiable here: structural checks run, but actual
  PowerPoint rendering and visual inspection remain unverified because no
  compatible renderer is installed.
