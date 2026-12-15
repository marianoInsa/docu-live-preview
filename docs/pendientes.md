# Pendientes conocidos — tanabe/markdown-live-preview

Estado al 2026-12-15: los 29 puntos de la lista están implementados y validados localmente en el branch `feat/cleanup-pendientes` (sin push remoto). Ver detalle y validaciones en `docs/progreso.md`.

## Lista (resuelta localmente)

1. [x] **Actualizar dependencias** — Dependabot: `dompurify` y `vite`. Hecho: DOMPurify 3.5.1, Vite 8.4.3, lockfile actualizado, Vitest/jsdom agregados.
   [PR #193](https://github.com/tanabe/markdown-live-preview/pull/193) · [PR #152](https://github.com/tanabe/markdown-live-preview/pull/152)
2. [x] **Link de GitHub en nueva pestaña** — agregado `target="_blank"` con `rel="noopener noreferrer"` al ícono del repo.
   [PR #112](https://github.com/tanabe/markdown-live-preview/pull/112)
3. [x] **Ejemplo de tabla con columna centrada** — agregado el caso de tres columnas izquierda/centro/derecha al template por defecto.
   [PR #134](https://github.com/tanabe/markdown-live-preview/pull/134)
4. [x] **Mostrar commit/versión desplegada** — hash del commit embebido en build (`__COMMIT_HASH__`, meta tag, footer) y pasado al build Docker con `COMMIT_SHA`.
   [Issue #59](https://github.com/tanabe/markdown-live-preview/issues/59)
5. [x] **Checkboxes con viñeta y negros al imprimir en dark mode** — clases de task list corregidas y CSS de impresión fuerza esquema/colores claros en checkboxes y descendientes.
   [Issue #179](https://github.com/tanabe/markdown-live-preview/issues/179)
6. [x] **Links internos `#seccion` en preview** — headings con IDs únicos tipo GitHub y scroll al heading dentro del preview.
   [Issue #192](https://github.com/tanabe/markdown-live-preview/issues/192)
7. [x] **Botón para copiar preview renderizado** — botón Copy Preview con HTML rico (tablas con estilos inline) y texto plano; Copy MD se mantiene.
   [Issue #39](https://github.com/tanabe/markdown-live-preview/issues/39)
8. [x] **Documento vacío / seleccionar todo en Android** — botón Clear para vaciar el documento actual; Reset conserva el tutorial.
   [Issue #146](https://github.com/tanabe/markdown-live-preview/issues/146)
9. [x] **Export PDF con descarga directa** — exportación directa con jsPDF/html2canvas paginado, sin diálogo de impresión.
   [Issue #174](https://github.com/tanabe/markdown-live-preview/issues/174) · [PR #175](https://github.com/tanabe/markdown-live-preview/pull/175)
10. [x] **Toggle RTL para preview** — checkbox RTL junto a Dark mode, aplica `direction: rtl` al preview y persiste.
    [PR #183](https://github.com/tanabe/markdown-live-preview/pull/183)
11. [x] **Ocultar editor / pantalla completa / invertir layout** — botones Preview only y Swap sides compatibles con el divider existente.
    [Issue #191](https://github.com/tanabe/markdown-live-preview/issues/191) · [Issue #196](https://github.com/tanabe/markdown-live-preview/issues/196) · [Issue #124](https://github.com/tanabe/markdown-live-preview/issues/124) · [Issue #56](https://github.com/tanabe/markdown-live-preview/issues/56)
12. [x] **Emoji shortcodes** — render de `:x:` con node-emoji en extensión inline de marked.
    [Issue #95](https://github.com/tanabe/markdown-live-preview/issues/95)
13. [x] **Highlight `==texto==`** — extensión inline que renderiza `<mark>`.
    [Issue #89](https://github.com/tanabe/markdown-live-preview/issues/89)
14. [x] **Alertas GFM `> [!NOTE]`** — callouts NOTE/TIP/IMPORTANT/WARNING/CAUTION con estilos en preview, exportaciones e impresión.
    [Issue #127](https://github.com/tanabe/markdown-live-preview/issues/127)
15. [x] **Toggle GitHub Markdown vs Markdown regular** — checkbox que alterna modo estricto/regular; el modo GitHub quita estilos inline del HTML crudo sin romper KaTeX y el regular permite `<p style="...">`.
    [Issue #96](https://github.com/tanabe/markdown-live-preview/issues/96)
16. [x] **Sync scroll bidireccional** — editor→preview y preview→editor con guarda anti-bucles; validado E2E.
    [Issue #61](https://github.com/tanabe/markdown-live-preview/issues/61) · [Issue #194](https://github.com/tanabe/markdown-live-preview/issues/194) · [PR #122](https://github.com/tanabe/markdown-live-preview/pull/122)
17. [x] **PDF vacío con documentos largos (>1500 líneas)** — paginación por cortes de DOM; documento de 1600 líneas genera 45 páginas no vacías.
    [Issue #130](https://github.com/tanabe/markdown-live-preview/issues/130)
18. [x] **Estilos de tabla al copiar a Outlook** — estilos computados de tabla/celdas se inlinean en el HTML copiado.
    [Issue #53](https://github.com/tanabe/markdown-live-preview/issues/53)
19. [x] **Freeze al copiar y pegar** — caso README de #35 reproducido en E2E (pegar, copiar y re-pegar) sin freeze; render sanitizado y linter con tope/debounce.
    [Issue #35](https://github.com/tanabe/markdown-live-preview/issues/35)
20. [x] **Error `EALLOWGIT` en `npm install`** — dependencia git `storehouse-js` reemplazada por `src/storage.js` sobre localStorage con migración legacy.
    [Issue #176](https://github.com/tanabe/markdown-live-preview/issues/176)
21. [x] **Renderizar LaTeX con KaTeX** — inline `$...$`, display `$$...$$`, casos `($Q$)` y bloques multilínea; CSS en preview, HTML, DOC y PDF.
    [Issue #54](https://github.com/tanabe/markdown-live-preview/issues/54) · [Issue #108](https://github.com/tanabe/markdown-live-preview/issues/108) · [Issue #182](https://github.com/tanabe/markdown-live-preview/issues/182) · [PR #148](https://github.com/tanabe/markdown-live-preview/pull/148) · [PR #86](https://github.com/tanabe/markdown-live-preview/pull/86) · [PR #114](https://github.com/tanabe/markdown-live-preview/pull/114)
22. [x] **Exportar HTML/DOC además de PDF** — menú de exportación con descarga directa de HTML standalone con estilos, DOC con estilos y PDF.
    [Issue #99](https://github.com/tanabe/markdown-live-preview/issues/99) · [Issue #57](https://github.com/tanabe/markdown-live-preview/issues/57) · [PR #98](https://github.com/tanabe/markdown-live-preview/pull/98)
23. [x] **Ctrl+S y estado por hash / link compartible** — `Ctrl+S` serializa el documento en `#md=...`; rutas `#doc=<id>` y fallback de IDs desconocidos.
    [PR #97](https://github.com/tanabe/markdown-live-preview/pull/97)
24. [x] **Linter de Markdown** — markdownlint integrado con marcadores de Monaco, debounce y hover.
    [Issue #133](https://github.com/tanabe/markdown-live-preview/issues/133) · [PR #144](https://github.com/tanabe/markdown-live-preview/pull/144)
25. [x] **Docker y workflow de deploy** — Dockerfile multi-stage con nginx y workflow GHCR; build y ejecución del contenedor validados localmente con Podman (imagen 82.4 MB, HTTP 200, assets, fallback SPA y app en navegador).
    [PR #128](https://github.com/tanabe/markdown-live-preview/pull/128)
26. [x] **Múltiples documentos / historial con tabs** — persistencia por ID, pestañas con crear/cerrar/cambiar y sincronización con la URL.
    [Issue #195](https://github.com/tanabe/markdown-live-preview/issues/195) · [PR #136](https://github.com/tanabe/markdown-live-preview/pull/136)
27. [x] **Reverse HTML → Markdown** — conversor con DOMParser inerte, botón HTML → MD desde portapapeles y apertura de `.html`.
    [Issue #60](https://github.com/tanabe/markdown-live-preview/issues/60)
28. [x] **Refresh de diseño/UX** — toolbar agrupada, pestañas, menú de exportación, alertas/KaTeX/tablas y responsive móvil con foco accesible.
    [Issue #49](https://github.com/tanabe/markdown-live-preview/issues/49)
29. [x] **PR paraguas con varias features** — integrado lo faltante (guardar MD, copiar código); divider, print/PDF y Mermaid ya estaban en main.
    [PR #62](https://github.com/tanabe/markdown-live-preview/pull/62)

## Ya implementado en `main` (verificado, candidatos a cerrar)

- **Dark mode**: [Issue #82](https://github.com/tanabe/markdown-live-preview/issues/82) · [PR #107](https://github.com/tanabe/markdown-live-preview/pull/107)
- **Abrir archivo `.md` local**: [Issue #169](https://github.com/tanabe/markdown-live-preview/issues/169) · [PR #164](https://github.com/tanabe/markdown-live-preview/pull/164) · [PR #65](https://github.com/tanabe/markdown-live-preview/pull/65)
- **Mermaid**: [Issue #111](https://github.com/tanabe/markdown-live-preview/issues/111) (comentario pide cerrarlo) · [PR #121](https://github.com/tanabe/markdown-live-preview/pull/121) · [PR #132](https://github.com/tanabe/markdown-live-preview/pull/132) · [PR #165](https://github.com/tanabe/markdown-live-preview/pull/165)
- **Print/PDF**: [PR #85](https://github.com/tanabe/markdown-live-preview/pull/85)
- **Iconos Monaco find/replace**: [PR #155](https://github.com/tanabe/markdown-live-preview/pull/155) (cubierto por #168)
- **Estilos arbitrarios (texto azul)**: [PR #172](https://github.com/tanabe/markdown-live-preview/pull/172) — no alineado con el diseño actual.

## Off-topic / spam (no son tareas del repo)

[Issue #173](https://github.com/tanabe/markdown-live-preview/issues/173) · [Issue #125](https://github.com/tanabe/markdown-live-preview/issues/125) · [Issue #118](https://github.com/tanabe/markdown-live-preview/issues/118) · [Issue #113](https://github.com/tanabe/markdown-live-preview/issues/113) · [Issue #105](https://github.com/tanabe/markdown-live-preview/issues/105) · [Issue #100](https://github.com/tanabe/markdown-live-preview/issues/100)
