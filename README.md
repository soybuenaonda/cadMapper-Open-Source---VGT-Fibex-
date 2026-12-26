# CADMapper Libre

Aplicación web **100% gratuita, pública, estática y sin límites de área artificiales** enfocada en planimetría 2D en formato `.dxf` (AutoCAD 2000 / `AC1015`, escala real `1:1` en metros), con tres módulos completamente independientes:

1. **Mapa 2D:** Extrae vialidad, nombres de calles, edificaciones, agua, áreas verdes y más desde OpenStreetMap en proyección UTM automática.
2. **Tablas de postes:** Importa listados de postes (`CSV`, `TSV`, `KML` o pegado directo desde Excel), los pagina automáticamente por planos y genera las tablas de coordenadas en `.dxf` (además de un `.dxf` opcional con los postes georreferenciados en UTM).
3. **Conversor Dec ↔ UTM:** Convierte lotes de miles de coordenadas entre Grados Decimales / DMS y UTM (`WGS 84`, `GRS 80`, `Internacional 1924`) con precisión geodésica Karney-Krüger de 6º orden (`< 0.001 mm`), pegado directo desde Excel, exportación a Excel (`Ctrl+V` / `.csv`), AutoCAD (`X,Y` / `.scr`), Google Earth (`.kml`), vista previa CAD 2D, vista en mapa y calculadora de 1 punto.

Compatible con **AutoCAD, Civil 3D, BricsCAD, QCAD, LibreCAD y Adobe Illustrator**.

---

## 1. Guía de uso

### Ejecutar en local
> Los navegadores bloquean los *Web Workers* si abres `index.html` directamente con `file://`. Usa un servidor web local:

**Windows (sin instalar Node ni Python):**
```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
# O en otro puerto si el 8080 está ocupado:
powershell -ExecutionPolicy Bypass -File .\serve.ps1 -Port 8081
```
Luego abre `http://localhost:8080/` (y `http://localhost:8080/tests/` para correr las pruebas unitarias).

**Con Python o Node.js (opcional):**
```bash
python -m http.server 8080
# o
npx serve .
```

### Pestaña 1: Mapa 2D
1. **Buscar ubicación:** Escribe una ciudad, dirección o coordenadas `lat, lon` (usa Nominatim).
2. **Seleccionar área:**
   - Pulsa **Dibujar** (o tecla `D`) y arrastra un rectángulo sobre el mapa.
   - Puedes **moverlo** desde el centro o **redimensionarlo** desde cualquiera de las 8 asas, usar **Usar vista** o escribir coordenadas exactas en **Coordenadas exactas (WGS84)**.
   - El panel muestra el área en $\text{km}^2$, dimensiones y zona UTM detectada automáticamente.
3. **Capas a incluir:** Activa o desactiva autopistas, vías principales, calles secundarias, senderos/peatonales, nombres de calles (`TEXT` orientado al ángulo de la vía), edificaciones 2D, agua, áreas verdes, ferrocarril, manzanas, uso de suelo, límites y marco.
4. **Geometría vial:** Elige entre **Ejes (centerlines)** o **Bordes (outlines)** con anchos editables en metros y unión booleana de intersecciones.
5. **Proyección y unidades:**
   - **Origen local `(0,0)`:** Traslada la esquina suroeste al origen (el resultado indica el desplazamiento exacto en UTM por si luego quieres georreferenciarlo).
   - **Coordenadas UTM reales:** Exporta `X = Este`, `Y = Norte` en **UTM WGS84** (ej. `EPSG:32619` / `EPSG:32616`), listo para superponer con levantamientos GPS, Google Earth o Civil 3D.
6. Pulsa **Generar y descargar DXF**. Si el área es grande, la app la divide automáticamente en bloques y rota entre servidores públicos de Overpass si alguno responde con `429`/`504`.

### Pestaña 2: Tablas de postes
Pensada para proyectos con cientos o miles de postes (por ejemplo, redes FTTH / telecomunicaciones) divididos en múltiples layouts (`PLANO 1`, `PLANO 2`, …):

1. **Importar postes:** Arrastra un archivo `.csv`, `.tsv`, `.txt` o `.kml`, o abre **"O pegar directo desde Excel"** y haz `Ctrl+C` → `Ctrl+V` directamente desde tu hoja. (También incluye un botón **Probar con 180 postes**.)
2. **Columnas y numeración:** Verifica las columnas detectadas (`ITEMS`, `LATITUD`, `LONGITUD`). Si lo necesitas, activa **Renumerar automáticamente** (`P0001`, `P0002`…) y visualiza/centra los postes sobre el mapa.
3. **Reparto por planos:**
   - **Capacidad fija:** Define filas por columna (ej. `60`) y columnas por plano (ej. `5` → `300` postes por plano).
   - **En N planos:** Indica en cuántos planos quieres repartir todos los postes y la app los distribuye equitativamente.
4. **Formato y dimensiones CAD:** Ajusta decimales, prefijo de plano (`PLANO `), etiqueta guía (`TABLA_TITULO_PLANO`) y medidas exactas de celdas/textos en unidades de papel.
5. **Descargar:**
   - **Generar y descargar DXF de tablas:** Descarga un `.dxf` con todas las tablas apiladas verticalmente en el formato `ITEMS | COORDENADAS (LATITUD | LONGITUD)`, listas para copiar y pegar en cada Layout sin depender de `DATALINK` de Excel.
   - **Descargar también postes en UTM (.dxf):** Genera un `.dxf` con los postes ubicados en sus coordenadas UTM reales (`POSTES_SIMBOLO` + `POSTES_ETIQUETA`) para superponerlos sobre el mapa de la Pestaña 1.

### Pestaña 3: Conversor Dec ↔ UTM
Herramienta de conversión geodésica bidireccional (`Decimales / DMS ↔ UTM`) integrada en el mismo entorno visual y 100% offline:

1. **Pegar desde Excel o cargar archivo:** Copia directamente columnas desde Excel (acepta punto o coma decimal, encabezados automáticos, columna ID, cota Z y formatos DMS `° ' "`), o arrastra un `.csv` / `.tsv` / `.txt`.
2. **Sistema y zona:** Permite zona UTM automática por punto o zona fija única para proyectos AutoCAD en borde de zona, elección de orden de columnas (`Lat,Lon` / `Lon,Lat` / `E,N` / `N,E`) y elipsoide (`WGS84`, `GRS80`, `INTL24`).
3. **Verificación automática:** Cada lote valida el error ida-vuelta en milímetros e incluye el botón **⇄ Invertir resultado → entrada**.
4. **Exportación directa:** Copiar TSV listo para pegar en Excel (`Ctrl+V`), copiar pares `X,Y` para AutoCAD, descargar `.csv` con BOM UTF-8, generar script `.scr` para AutoCAD (puntos, polilínea o polígono con etiquetas) y exportar `.kml` para Google Earth.
5. **Vistas interactivas:** Tabla filtrable, **Vista Previa CAD (2D)** en SVG con escala real, **Ver en Mapa** sobre Leaflet y **Calculadora 1 Punto** con convergencia de meridianos y factor de escala.

---

## 2. Despliegue gratuito

Al ser un proyecto 100% estático (sin paso de compilación ni claves de API), se publica directamente:

- **GitHub Pages:** Sube el repositorio a GitHub y en *Settings → Pages → Build and deployment* selecciona **GitHub Actions** (ya incluye `.github/workflows/pages.yml` y `.nojekyll`).
- **Netlify:** Arrastra la carpeta a Netlify Drop o conecta el repo (`netlify.toml` incluido).
- **Vercel:** Importa el repositorio (`vercel.json` incluido).

---

## 3. Contexto técnico del proyecto (para desarrolladores y Antigravity)

Esta sección documenta la arquitectura, convenciones y estado actual del código para retomar el desarrollo en otra máquina o sesión sin perder contexto.

### Decisiones de arquitectura y restricciones
- **Sin bundler ni Node.js obligatorio:** HTML + CSS + JavaScript ES6 modular usando IIFEs que exponen namespaces globales sobre `self` (para compartir código entre `window` y el *Web Worker* sin problemas de módulos en servidores simples).
- **Dependencias locales (sin CDN obligatorio):** `vendor/leaflet/` (Leaflet 1.9.4) y `vendor/clipper.js` (ClipperLib 6.4.2) están commiteados localmente.
- **Separación estricta de módulos:** El módulo de extracción de mapas (`js/app/*` + `js/worker/*`) y el módulo de tablas de postes (`js/tables/*`) **no comparten estado ni lógica de negocio**. Solo comparten las utilidades puras `CMDxf` (escritor DXF), `CMGeo` (proyección UTM) y el objeto `map` de Leaflet para la vista previa visual de los postes.
- **Zero API keys / 100% cliente:** Todo corre en el navegador (Overpass API público + Nominatim público). Los ajustes del usuario se persisten en `localStorage` bajo claves separadas (`cadmapper-libre:settings:v1`, `cadmapper-libre:view:v1`, `cadmapper-libre:tables:v1`).

### Mapa de archivos y namespaces

| Archivo | Namespace | Responsabilidad |
|---|---|---|
| `index.html` | — | Layout principal: sidebar con 2 pestañas (`#tab-map` y `#tab-tables`), mapa a pantalla completa (`#map`) y barra flotante. |
| `css/styles.css` | — | Tema oscuro estilo CAD, responsivo (móvil con drawer). Incluye `[hidden] { display: none !important; }`. |
| `js/shared/config.js` | `self.CMConfig` | Capas DXF y colores ACI, clasificación vial (`highway`/`major`/`minor`/`path`), ajustes por defecto y lista de 4 mirrors públicos de Overpass. |
| `js/shared/geo.js` | `self.CMGeo` | Proyección UTM WGS84 directa/inversa (fórmulas de Snyder, precisión < 5 cm, incluye excepciones de Noruega/Svalbard), cálculo de área $\text{km}^2$ y marco UTM (`computeFrame`). |
| `js/worker/dxf.js` | `self.CMDxf` | Escritor DXF R2000 (`AC1015`) propio por bloques (`Blob`). Genera `HEADER` (`$INSUNITS=6`, `$MEASUREMENT=1`, `$HANDSEED`), `TABLES`, `BLOCKS`, `ENTITIES` (`LWPOLYLINE`, `TEXT` centrado medio-centro con codificación `\U+XXXX` para acentos) y `OBJECTS`. Se carga tanto en el Worker como en `index.html` (usado por `CMTableDxf`). |
| `js/worker/geometry.js` | `self.CMGeom` | Recorte de polilíneas (Liang-Barsky), recorte de polígonos (Clipper), ensamblaje de anillos de multipolígonos OSM y búfer + unión booleana de contornos viales (`roadOutlines`, escala `100` = 1 cm). |
| `js/worker/overpass.js` | `self.CMOverpass` | Construcción de consultas Overpass según toggles, división en tiles, concurrencia (`CONCURRENCY = 2`), reintentos con espera exponencial, rotación de servidores ante `429`/`504`, subdivisión automática en 4 sub-tiles (`MAX_SPLIT_DEPTH = 4`) e ingesta inmediata a `Float64Array` deduplicando por id OSM. |
| `js/worker/builder.js` | `self.CMBuilder` | Convierte las entidades proyectadas al DXF final, calcula contornos viales si aplica, coloca `NOMBRES_CALLES` orientados y espaciados, y dibuja `MARCO`. |
| `js/worker/worker.js` | *(Web Worker)* | Orquesta `computeFrame` → `CMOverpass.download` → `CMBuilder.build`. Mensajes entrantes: `{ type: 'start', bbox, settings }`. Salientes: `progress`, `log`, `done` (`blob`, `stats`, `meta`), `error`. |
| `js/app/selection.js` | `window.CMSelection` | Rectángulo interactivo en Leaflet (Pointer Events para dibujar, arrastre del rectángulo, 8 asas de redimensión, asa central de movimiento y etiqueta flotante de área). |
| `js/app/search.js` | `window.CMSearch` | Buscador con Nominatim (respetando throttle de 1.1 s, sin autocompletado) + parser directo de coordenadas `lat, lon`. |
| `js/app/main.js` | *(IIFE)* | Inicializa mapa Leaflet (4 mapas base), ajustes, selección, worker de mapa, conmutador de pestañas (`switchTab`) y arranca `CMTablesUI.init({ map, toast })`. |
| `js/tables/parser.js` | `self.CMTableParser` | Parser independiente de CSV/TSV/Excel (detecta delimitador `\t`/`;`/`,`, encabezados, coma decimal) y KML (`Placemark > Point`). Incluye `extractPoles` con renumeración opcional y `sampleCSV`. |
| `js/tables/dxf-tables.js` | `self.CMTableDxf` | Paginación (`capacity` vs `sheets`), `buildTablesDXF` (genera tablas en capas `TABLA_BORDES`, `TABLA_ENCABEZADOS`, `TABLA_TEXTOS`, `TABLA_TITULO_PLANO`) y `buildPolesUTMDXF` (genera símbolos + etiquetas en UTM). |
| `js/tables/ui.js` | `window.CMTablesUI` | Controlador completo de la pestaña *Tablas de postes*: dropzone, pegado de Excel, mapeo de columnas, vista previa de reparto, capa de marcadores en Leaflet (`L.canvas`) y descargas DXF. |
| `js/converter/utm-engine.js` | `window.UTMEngine` | Motor geodésico Karney-Krüger de 6º orden (`WGS84`, `GRS80`, `INTL24`), parser flexible Excel/CSV/DMS, conversión por lotes con validación ida-vuelta y generadores TSV / AutoCAD `.scr` / KML. |
| `js/converter/ui.js` | `window.CMConverterUI` | Controlador completo de la pestaña *Dec ↔ UTM*: sidebar de entrada/configuración, tabla de resultados, exportaciones Excel/AutoCAD/KML, vista previa CAD 2D SVG, capa Leaflet y calculadora de 1 punto. |
| `tests/index.html` | — | Suite de **54 pruebas unitarias** en navegador (UTM, recortes, Clipper, consultas Overpass, DXF centerline/outline × local/utm, parser de tablas, paginación, DXF de tablas/postes y conversor Dec ↔ UTM). |
| `serve.ps1` | — | Servidor HTTP estático en PowerShell 5.1+ para desarrollo en Windows sin dependencias externas. |

### Capas DXF generadas

**Módulo Mapa 2D:** `AUTOPISTAS` (ACI 1), `VIAS_PRINCIPALES` (30), `VIAS_SECUNDARIAS` (7), `PEATONALES` (9), `VIAS_CONTORNO` (7), `NOMBRES_CALLES` (2), `EDIFICACIONES` (4), `AGUA` (5), `AGUA_CAUCES` (150), `AREAS_VERDES` (3), `MANZANAS` (40), `USO_SUELO` (190), `FERROCARRIL` (6), `LIMITES` (120), `MARCO` (7).

**Módulo Tablas de Postes:** `TABLA_BORDES` (7), `TABLA_ENCABEZADOS` (2), `TABLA_TEXTOS` (7), `TABLA_TITULO_PLANO` (4), `POSTES_SIMBOLO` (1), `POSTES_ETIQUETA` (7).

### Posibles mejoras futuras (ideas para continuar)
- Asignación espacial automática de postes por cuadrícula/polígono (cargar o dibujar los cuadros `PLANO 1..N` en el mapa y que cada tabla incluya únicamente los postes dentro de su cuadro).
- Lectura nativa de archivos `.xlsx` directamente (añadiendo SheetJS en `vendor/`).
- Exportación de un script **AutoLISP (`.lsp`)** generado desde la app para insertar automáticamente cada tabla en su Layout (`PLANO 1`, `PLANO 2`, …) dentro de plantillas `.dwg` existentes.

---

## Atribución
Datos cartográficos © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright) (licencia ODbL), consultados mediante **Overpass API** y **Nominatim**.
