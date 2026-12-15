# Progreso — limpieza de pendientes

Fecha: 2026-12-15. Branch local: `feat/cleanup-pendientes`.

## Base validada

- 159 tests unitarios en verde (`npm test`, 8 archivos con Vitest y jsdom).
- `npm run build` en verde con Vite 8.4.3.
- E2E con Playwright contra build estático: 39/39 core, 18/18 sync/linter/share, 26/26 mobile/print/layout, 19/19 issue #35/archivos, 9/9 exportaciones.
- PDF largo de 1600 líneas: 45 páginas, 45 imágenes incrustadas, 14.4 MB; todas las páginas renderizadas tienen contenido (ninguna vacía).
- Build de contenedor validada con Podman 6.2 (WSL): imagen `localhost/markdown-live-preview:local` de 82.4 MB, nginx sirviendo 200, `commit-hash` inyectado con `COMMIT_SHA`, fallback SPA, assets y app cargada en Playwright sin errores de consola.
- Cambios solo en el branch local `feat/cleanup-pendientes`; sin push remoto.

## Tareas implementadas (según `docs/pendientes.md`)

1. Dependencias actualizadas a DOMPurify 3.5.1 y Vite 8.4.3 con lockfile, más Vitest y jsdom configurados.
2. El ícono de GitHub en `index.html` abre en nueva pestaña con `target="_blank"` y `rel="noopener noreferrer"`.
3. El template por defecto incluye un ejemplo de tabla con columnas izquierda, centrada y derecha.
4. `vite.config.mjs` define `__COMMIT_HASH__` desde entorno o `git rev-parse`, el footer muestra el commit y el workflow Docker pasa `COMMIT_SHA` al build.
5. Los checkboxes de tareas ya no muestran viñeta y el CSS de impresión fuerza `color-scheme: light`, colores claros y checkboxes legibles en dark mode.
6. Los headings reciben IDs únicos tipo GitHub y los links internos `#seccion` navegan con scroll suave al heading correspondiente sin romper el hash del documento.
7. El botón "Copy Preview" copia el HTML renderizado y texto plano desde `src/clipboard.js` con estilos de tabla inline.
8. Se agregó el botón "Clear" para vaciar el documento actual con confirmación; "Reset" mantiene el tutorial por defecto.
9. Export PDF descarga directa con jsPDF y html2canvas paginado por bloques, con indicador de progreso por página y sin diálogo de impresión.
10. Checkbox RTL junto a Dark mode que aplica `.rtl` al preview y persiste la preferencia.
11. Botones "Preview only" y "Swap sides" para ocultar el editor o invertir el layout, compatibles con el resizer existente.
12. Los emoji shortcodes `:x:` se renderizan con node-emoji como `span` accesible con `role="img"` y `aria-label`.
13. La sintaxis `==texto==` se convierte en `<mark>` mediante una extensión de marked.
14. Las alertas GFM `> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING` y `CAUTION` se renderizan como callouts con estilos propios en preview, exportaciones e impresión.
15. El checkbox "GitHub Markdown" alterna `githubMode`: en modo GitHub elimina solo los estilos inline del HTML crudo y preserva los estilos internos de KaTeX; en modo regular permite HTML inline como `<p style="...">`.
16. Sync scroll bidireccional con checkbox: editor a preview y preview a editor por ratio, con guarda para evitar bucles.
17. La exportación PDF paginada divide listas, tablas, bloques de código y contenedores largos en páginas A4 con solo los nodos de cada página; documento de 1600 líneas validado sin páginas vacías.
18. El copiado del preview inlinea estilos de tablas, celdas y encabezados para conservar el formato al pegar en Outlook.
19. El render pasa siempre por DOMPurify, el linter se difiere con tope de 100k caracteres y el caso del README de #35 se reprodujo en E2E sin freeze al pegar, copiar y volver a pegar.
20. Se reemplazó la dependencia git `storehouse-js` por `src/storage.js` sobre `localStorage`, con migración de claves legacy MD5, eliminando el error `EALLOWGIT`.
21. Render de LaTeX con KaTeX para inline `$...$`, display `$$...$$`, display en una línea y casos como `($Q$)`, con CSS aplicado en preview, HTML, DOC y PDF.
22. Menú de exportación con descarga directa de HTML standalone con estilos, DOC con estilos recolectados y PDF; los estilos de alerts y KaTeX ya no dependen de `#output`.
23. `Ctrl+S` guarda el documento, serializa el Markdown comprimido en el hash `#md=...` y se soportan rutas por hash para documentos (`#doc=...`) y headings; al editar un doc compartido la URL pasa a `#doc=<id>` y un `#doc=` desconocido cae al documento activo.
24. Linter de Markdown con markdownlint en `src/linter.js`, mostrado como marcadores de Monaco con debounce y hover habilitado.
25. Se agregaron `Dockerfile` multi-stage (build Node y serve con nginx) y workflow de GitHub Actions que publica imágenes en GHCR, con instrucciones de self-hosting en el README.
26. `src/documents.js` persiste múltiples documentos en `localStorage`, y la UI muestra pestañas, botón "+ New", cierre y guardado por documento/URL.
27. `src/html-to-markdown.js` convierte HTML a Markdown usando DOMParser inerte (sin ejecutar scripts/handlers), preserva underline como `<u>` y convierte tablas, listas, código y alineaciones; el botón "HTML → MD" lee el portapapeles y abrir un archivo `.html` también lo convierte.
28. Refresco visual y de UX en `public/css/style.css` e `index.html`: toolbar agrupada, menú de exportación, pestañas de documentos, estilos de alertas/KaTeX/tablas, layout responsive con apilado móvil y foco accesible.
29. PR paraguas #62 revisado e integrado: guardar MD, divider redimensionable, print/PDF, botón de copiar código en bloques y flowchart con Mermaid; se descartó el resto sin cambios necesarios.

## Correcciones de QA aplicadas

- Modo GitHub Markdown conserva los estilos inline generados por KaTeX y solo elimina `style` del HTML crudo del usuario.
- HTML→Markdown parsea con `DOMParser` inerte para evitar handlers/recursos activos.
- Docker/workflow usan `COMMIT_SHA`, que `vite.config.mjs` sí lee para embeber el hash.
- Selectores de alerts y math pasaron de `#output` a `.markdown-body` para aplicar en HTML/DOC/PDF exportados.
- DOC export incrusta los estilos recolectados de la página (KaTeX y alerts incluidos).
- Impresión en dark mode fuerza colores claros también en código, tablas, links, blockquotes, headings y marks.
- `shareHash` se limpia al editar/resetear/limpiar y la URL se normaliza a `#doc=<id>`; `#doc=` inválido cae al documento activo.
- PDF largo reescrito para renderizar por página solo los nodos de esa página (listas/tablas/pre/contenedores divididos).

## Ya implementado en `main` (verificado)

- Dark mode.
- Abrir archivo `.md` local.
- Diagramas Mermaid.
- Print/PDF.
- Iconos de find/replace en Monaco.
- Estilos arbitrarios (texto azul).

## Validación ejecutada

- `npm test`: 8 archivos, 159 tests, todos verdes.
- `npm run build`: exitoso; `dist/index.html` incluye meta `commit-hash` y el bundle el hash del commit.
- E2E Playwright: core/UI/clipboard/tabs 39/39; sync/linter/Ctrl+S/share 18/18; mobile/print/layout 26/26; issue #35/archivos/HTML→MD 19/19; exportaciones HTML/DOC/PDF 9/9.
- PDF largo: 45 páginas con 45 imágenes incrustadas; `pdftoppm` + PIL confirma que ninguna página está vacía.
- Archivos exportados: HTML contiene CSS `.markdown-body .markdown-alert` y `.markdown-body .katex-display`; DOC contiene `xmlns:o`, CSS de KaTeX/alerts y estilos inline de tabla; PDF corto tiene imagen incrustada.
- Podman: `podman build --build-arg COMMIT_SHA=a3728c2 -t markdown-live-preview:local .` exitoso; contenedor `-p 8080:80` validado por HTTP en `127.0.0.1` (localhost IPv6 del forwarding WSL no respondió, sí IPv4): `/` 200 con meta `a3728c2`, `/some/route` fallback 200 al index, `/css/style.css` y `/assets/*` 200 con tipos correctos; smoke Playwright sobre `http://127.0.0.1:8080/` con h1, KaTeX (2), Mermaid SVG (1), editor, pestaña y footer `Commit a3728c2`, sin errores de consola.

## Checks deterministas y CI (2026-12-15)

- `npm run lint`: ESLint (JS), Stylelint (CSS), markdownlint-cli2 (Markdown) y `scripts/validate-yaml.mjs` (workflows YAML + JSON).
- `npm run typecheck`: `tsc --noEmit` con `checkJs` sobre `src`, `test`, `scripts`, configs y `e2e`; declaraciones globales en `src/globals.d.ts`.
- `npm run test:coverage`: Vitest con 159 tests y umbrales de cobertura (statements 80%, branches 70%, functions 85%, lines 80%; `main.js` queda cubierto por E2E).
- `npm run test:e2e`: suite Playwright versionada con 16 tests en `e2e/` (core, exports, sync/linter/share, layout/print/mobile, issue #35).
- Hooks Husky: `pre-commit` ejecuta lint-staged (ESLint/Stylelint/markdownlint/YAML), `commit-msg` ejecuta commitlint conventional y `pre-push` ejecuta `npm run verify`.
- CI en `.github/workflows/ci.yml`: jobs `verify` (lint + typecheck + cobertura + build), `e2e` (Playwright dentro de `mcr.microsoft.com/playwright:v1.66.0-noble`, sin descargar navegadores) y `container` (Docker build + smoke HTTP/meta/fallback/CSS).
- Workflow Docker de GHCR corregido: nombre de imagen en minúsculas y caché de build GHA (`cache-from`/`cache-to`).
- Evidencia local: `npm run verify` OK, `npm run test:e2e` 16/16 en 51.8s, hooks ejecutados durante los commits atómicos.
- Evidencia remota: runs `49466880086` (CI) y `49466880069` (Docker) en verde sobre el commit `0646523`.

## Pendiente / limitaciones conocidas

- Ejecución real del workflow GHCR en GitHub Actions no se probó en remoto (requiere push); el build de contenedor equivalente sí se validó localmente con Podman.
- Clipboard rico en Outlook/Safari reales y layout en Android físico no se probaron en dispositivos reales; se validó en Chromium con Playwright y jsdom.
- Fallo de cuota de `localStorage` sigue siendo silencioso en `src/storage.js` (se mitigó con `try/catch` y sin crashes, pero no hay aviso visual dedicado al usuario).
