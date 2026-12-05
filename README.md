# Checkly Checker — Monitoreo de estado de formularios de contacto (Fase 1)

Proyecto de [Checkly CLI](https://www.checklyhq.com/docs/) en TypeScript con
6 Browser Checks que validan **solo el estado** de los formularios de
contacto de Elementor/WPForms en 6 sitios WordPress:

## Capturas

![Vista 1](docs/shot-1.png)
![Vista 2](docs/shot-2.png)
![Vista 3](docs/shot-3.png)
![Vista 4](docs/shot-4.png)
![Vista 5](docs/shot-5.png)


- prismalia.com (usa **WPForms**, no el widget nativo de Elementor)
- asociacionappa.es
- aprocm.com
- mentabeauty.es
- psymtec.es
- competitionactually.com

**Alcance de esta fase:** solo se verifica que el formulario carga, se puede
llenar, se envía y muestra alguna confirmación. **NO se valida** si el
correo llega al destinatario final (fase posterior).

## Estructura del proyecto

```
checkly.config.ts              # Config del proyecto Checkly (frecuencia, runtime, etc.)
__checks__/
  helpers/
    form-check-utils.ts        # Datos QA, detección de WAF, clasificación de resultado Elementor
  form-check-<sitio>.check.ts  # Definición del BrowserCheck (nombre, tags, frequency, activated)
  form-check-<sitio>.spec.ts   # Script Playwright real (navegar, llenar, enviar, verificar)
scripts/
  inspect-forms.ts             # Exploración de selectores reales (antes de escribir los checks)
  inspect-submit.ts            # Envío exploratorio único para capturar el DOM de éxito/error
  status-report.ts             # Reporte vía API REST de Checkly (tabla de estado)
```

## Datos de prueba usados

- Nombre: `Monitoreo QA`
- Email: `monitoreo+{slug-del-sitio}@qa-monitoring.example.com`
- Mensaje: `Prueba automática de monitoreo — ignorar`

## Cómo correr los checks localmente

1. Instalar dependencias:
   ```
   npm install
   npx playwright install chromium
   ```
2. Configurar `.env` con `CHECKLY_API_KEY` y `CHECKLY_ACCOUNT_ID` (no se
   versiona, ver `.gitignore`).
3. Ejecutar la suite completa contra la nube de Checkly (no despliega nada,
   solo corre los scripts en un runner temporal):
   ```
   npx checkly test --reporter list
   ```
   O un solo check:
   ```
   npx checkly test __checks__/form-check-prismalia.check.ts --reporter list
   ```

## Cómo desplegar

Solo después de confirmar que los resultados locales tienen sentido:

```
npx checkly deploy
```

Todos los checks se crean con `activated: false` y `frequency: 1440`
(diaria) — es decir, **no habrá corridas automáticas** hasta que se
activen explícitamente desde el dashboard de Checkly o cambiando
`activated: true` en cada `*.check.ts` y volviendo a desplegar.

## Qué significa cada estado

Los checks lanzan errores con un prefijo que identifica la causa exacta,
visible en los logs de Checkly y en el reporte de `status-report.ts`:

| Prefijo del error | Significado |
|---|---|
| *(sin error / check en verde)* | **Éxito real**: se detectó la confirmación de éxito propia del sitio (mensaje `.elementor-message-success`, o redirección a `/gracias/` en prismalia). |
| `POSIBLE_BLOQUEO_RECAPTCHA` | El formulario respondió con un mensaje de error de reCAPTCHA, o no respondió nada tras el envío (formulario "colgado"). **No implica que el formulario esté roto** — es el comportamiento esperado al correr desde la infraestructura en la nube de Checkly con reCAPTCHA v3 activo. |
| `POSIBLE_BLOQUEO_DE_WAF` | La página devolvió un challenge tipo Cloudflare/"Bot Verification" en lugar del contenido real, **antes** de llegar al formulario. Distinto de reCAPTCHA: es el WAF/CDN del sitio bloqueando la IP de Checkly, no el formulario en sí. |
| `FALLO_REAL_DE_FORMULARIO` | Error genuino: el formulario no cargó, un campo no existe, o el servidor devolvió un error no relacionado con reCAPTCHA/WAF. Esto sí requiere atención. |

## Resultado de la corrida de prueba local (antes de cualquier deploy)

Ejecutado con `npx checkly test` desde `eu-central-1`:

| Sitio | Resultado | Causa |
|---|---|---|
| prismalia.com | ❌ FALLO | `POSIBLE_BLOQUEO_DE_WAF` — la página devolvió un challenge "Bot Verification" antes de llegar al formulario (en otra corrida sí cargó y **el envío tuvo éxito real**, redirección a `/gracias/` confirmada) |
| asociacionappa.es | ✅ / ⚠️ intermitente | Ver sección "Sitios a revisar manualmente" — el formulario existe pero renderiza con `visibility: hidden` en algunas cargas |
| aprocm.com | ❌ FALLO | `POSIBLE_BLOQUEO_RECAPTCHA` — formulario llenado y enviado correctamente, pero sin confirmación de reCAPTCHA validado |
| mentabeauty.es | ❌ FALLO | `POSIBLE_BLOQUEO_RECAPTCHA` — mensaje explícito "falló la validación de reCAPTCHA" |
| psymtec.es | ❌ FALLO | `POSIBLE_BLOQUEO_RECAPTCHA` — mensaje explícito "falló la validación de reCAPTCHA" |
| competitionactually.com | ❌ FALLO | `POSIBLE_BLOQUEO_RECAPTCHA` / `POSIBLE_BLOQUEO_DE_WAF` (varió entre corridas) |

**Interpretación:** los 5 fallos observados son consistentes con el
comportamiento anticipado por el usuario — reCAPTCHA v3 y/o el WAF del
hosting bloqueando peticiones desde la infraestructura en la nube de
Checkly — **no** con formularios rotos. En ninguna corrida se observó un
`FALLO_REAL_DE_FORMULARIO`. Se recomienda revisar visualmente los
screenshots/videos adjuntos a cada resultado en el dashboard de Checkly
antes de decidir el manejo definitivo de reCAPTCHA (bypass server-side).

## Sitios a revisar manualmente

- **asociacionappa.es**: el `form.elementor-form` de la página `/contacto/`
  se detectó con `visibility: hidden` en una inspección exploratoria (incluso
  tras hacer scroll), pero **sí fue visible e interactuable** en otra corrida
  posterior del check completo. Esto sugiere una condición intermitente,
  posiblemente una animación de entrada de Elementor que no siempre se
  dispara. **No relacionado con reCAPTCHA.** Recomendado: revisar
  manualmente la configuración de animación de entrada del widget de
  formulario en el editor de Elementor de ese sitio.

## Bypass de reCAPTCHA (fase 2) — snippet WPCode

Para evitar que reCAPTCHA v3 bloquee las corridas desde la nube de Checkly
**sin desactivar reCAPTCHA para visitantes reales**, se añadió un mecanismo
de bypass condicional server-side:

1. **`wpcode-snippets/qa-recaptcha-bypass.php`**: snippet PHP para pegar en
   el plugin [WPCode](https://wordpress.org/plugins/insert-headers-and-footers/)
   de cada sitio (tipo "PHP Snippet", inserción "Run Everywhere"). Solo
   omite la verificación de reCAPTCHA cuando la petición incluye el header
   `X-QA-Monitoring-Token` con el secreto correcto — el resto de la
   validación del formulario sigue funcionando normalmente, y el
   comportamiento para visitantes reales no cambia en absoluto.
   - Soporta **Elementor Pro Forms** (usando el patrón oficial de
     `remove_action()` documentado en
     [developers.elementor.com/docs/hooks/form-validation](https://developers.elementor.com/docs/hooks/form-validation/))
     y **WPForms** (usando el filtro `wpforms_process_before_form_data`).
2. **`__checks__/helpers/form-check-utils.ts`** → `applyQaRecaptchaBypassHeader()`:
   añade ese header a la petición de envío desde cada check, leyendo el
   secreto de la variable de entorno `QA_MONITORING_BYPASS_SECRET`.

### Cómo activarlo

1. Genera un secreto único y largo, por ejemplo:
   ```
   openssl rand -hex 32
   ```
2. Instala el plugin WPCode en cada uno de los 6 sitios (si no lo tienen).
3. Pega el contenido de `wpcode-snippets/qa-recaptcha-bypass.php` como PHP
   Snippet en cada sitio, reemplazando el valor de
   `QA_MONITORING_BYPASS_SECRET` por el secreto generado (el **mismo**
   secreto en los 6 sitios, para simplicidad).
4. Configura el mismo secreto en Checkly:
   ```
   npx checkly env add QA_MONITORING_BYPASS_SECRET "<tu-secreto>"
   ```
5. Vuelve a correr `npx checkly test` — los checks deberían pasar con
   `SUCCESS` real en lugar de `POSIBLE_BLOQUEO_RECAPTCHA`.

**Nota de seguridad:** este diseño usa un secreto compartido entre los 6
sitios por simplicidad. Si en el futuro se escala a "cientos de sitios",
se recomienda pasar a secretos por sitio (ej. `QA_BYPASS_TOKEN_<SLUG>` en
Checkly + un secreto distinto por instalación de WPCode) para limitar el
impacto si un secreto se filtra. El bypass no persiste entre peticiones
(no hay caché ni estado guardado), así que no hay riesgo de dejar
reCAPTCHA desactivado accidentalmente para tráfico real.

## Bloqueos de WAF gestionados por el proveedor de hosting (ej. prismalia.com)

Algunos sitios devuelven `POSIBLE_BLOQUEO_DE_WAF` (challenge tipo "Bot
Verification") de forma consistente. En estos casos **no hay ningún
snippet ni configuración de Checkly que lo resuelva** — a diferencia del
bypass de reCAPTCHA (que es un ajuste a nivel de plugin/tema, controlable
por el dueño del sitio), este bloqueo ocurre en el **firewall perimetral
del servidor** (Imunify360, ModSecurity, CSF, etc.), que en hosting
compartido/reseller suele estar **gestionado centralmente por el
proveedor de hosting**, no expuesto en el cPanel/WHM del cliente.

Intentar "solucionarlo" con fingerprinting o técnicas de evasión de
detección de automatización violaría la misma restricción de "no evasión"
definida para reCAPTCHA — por eso **no se implementó** ningún workaround
técnico. La única vía correcta es administrativa: solicitar al proveedor
de hosting que añada las IPs de Checkly a la whitelist del WAF.

Dado que este patrón puede repetirse en más sitios a futuro, se usa esta
plantilla de ticket de soporte:

> **Asunto:** Whitelist de IPs en el WAF del servidor (falsos positivos de "Bot Verification")
>
> Hola,
>
> Nuestro sistema de monitoreo automatizado (Checkly, corriendo Chromium
> real vía Playwright, no un bot malicioso) está siendo bloqueado por el
> WAF del servidor con una página de "Bot Verification" al acceder a
> `<URL_DEL_SITIO>`. Necesitamos que las siguientes IPs sean añadidas a la
> whitelist del firewall/WAF a nivel de servidor (Imunify360/ModSecurity/CSF):
>
> ```
> 3.74.107.228
> 3.78.155.165
> 3.125.108.148
> 18.184.0.56
> 18.193.141.226
> 18.197.172.39
> 84.16.252.216
> 84.16.252.217
> 84.16.252.218
> 84.16.252.219
> 84.16.252.220
> 84.16.252.221
> 84.16.252.222
> 84.16.252.223
> ```
>
> Estas corresponden a la región `eu-central-1` de Checkly. Gracias.

Este texto también está disponible en
`wpcode-snippets/waf-whitelist-support-ticket.txt` para copiar/pegar
directamente en un ticket de soporte.

**Estado de prismalia.com:** bloqueado de forma intermitente por el WAF
del hosting (`poseidon.dns-es.com`). El usuario confirmó que **no** tiene
acceso a la gestión de whitelist de Imunify360 ni desde cPanel ni desde
WHM (la instalación de WHM disponible no expone esa sección — probablemente
gestionada por el proveedor a otro nivel). **Acción pendiente:** enviar el
ticket de soporte anterior al proveedor de hosting/reseller de
prismalia.com.

## Reporte de estado vía API REST

Después de desplegar y dejar correr los checks (activados), se puede generar
la tabla resumen con:

```
npx tsx scripts/status-report.ts
```

Usa los endpoints públicos de Checkly:
- `GET /v1/checks` (filtrado por tag `contact-form`)
- `GET /v1/check-statuses`
- `GET /v2/check-results/{checkId}` (para extraer la causa del último fallo)

Requiere `CHECKLY_API_KEY` y `CHECKLY_ACCOUNT_ID` en el entorno (`.env`).

## Interfaz web (Checkly Checker UI)

Se añadió una interfaz web sencilla para gestionar proyectos y ejecutar checks de formularios de forma visual.

### Cómo iniciarla

```
npm run ui
```

Abre `http://localhost:3456` en tu navegador.

### Funcionalidades

- **Crear proyecto:** escribe un nombre (ej. *Asociación APPA*) y pega las URLs de los formularios, una por línea.
- **Comprobar formularios:** pulsa el botón verde para ejecutar `npx checkly test` con checks dinámicos generados a partir de tus URLs.
- **Ver resultados:** la interfaz muestra el estado de cada URL (éxito/fallo/desconocido), la duración y un enlace al dashboard de Checkly para ver el detalle completo.

### Estructura de la UI

```
ui/
  server.js              # API Express y generación dinámica de checks
  public/
    index.html           # Interfaz principal
    app.js               # Lógica del frontend
    styles.css           # Ajustes visuales
  templates/
    dynamic-check.ts     # Plantilla del BrowserCheck
    dynamic-spec.ts      # Plantilla del spec de Playwright
  data/
    projects.json        # Proyectos creados (persistencia local)
    results.json         # Resultados de las últimas ejecuciones
```

Nota: los checks generados son genéricos y detectan formularios de Elementor, WPForms, Contact Form 7 o formularios comunes. Si un sitio requiere selectores específicos, sigue siendo posible añadir checks manuales en `__checks__/` como en la Fase 1.
# Checkly-Form_Auditor
