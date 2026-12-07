# Plataforma Comercial Multiusuario IoT · Control, Monitoreo, Administración, Visión CV, Sensores y Voz IA

Sistema web integral y responsivo (*Mobile First* · *Zero-Scroll*) para la comercialización, operación remota multimodal (joystick, botones RC, visión por computadora, sensores inerciales y voz en lenguaje natural con IA), telemetría en tiempo real con trazabilidad por origen y administración de vehículos IoT (**Excavadora IoT** y **Rover Explorador 4WD**). Conecta mediante **HTTPS (`Fetch API` con `async/await`)** y **WebSocket Seguro (`WSS`)** con **Python / FastAPI** en **AWS**, servicio auxiliar de **IA por Voz (`POST /voice/interpret`)** y base de datos **Amazon RDS MySQL (`vehiculo_iot`)**.

- **Aplicación en producción (GitHub Pages)**: [https://checojeje.github.io/control_iot/](https://checojeje.github.io/control_iot/)
- **Repositorio Frontend**: [https://github.com/checojeje/control_iot](https://github.com/checojeje/control_iot)
- **Repositorio Backend FastAPI**: [https://github.com/checojeje/api-vehiculo-iot](https://github.com/checojeje/api-vehiculo-iot)
- **Documentación Swagger `/docs`**: [https://api-iot-sergio.duckdns.org/docs](https://api-iot-sergio.duckdns.org/docs)

---

## 1. Módulos Integrados de la Plataforma

1. **Módulo de CONTROL**:
   - **Selector Dinámico de Unidad Activa**: Cambia en caliente la unidad física operada, adaptando los botones táctiles a las capacidades reales de cada modelo y actualizando la suscripción WebSocket.
   - **Joystick Virtual Direccional**: Soporte táctil multipunto (`Pointer Events`), mouse y teclado (`WASD` / Flechas), con telemetría de ángulo, potencia y retorno automático a **Detener**.
   - **Paro de Emergencia Prioritario (`DETENER VEHÍCULO`)** y **Modo Automático (`DEMO`)** con barra de progreso y cancelación instantánea.

2. **Módulo de MONITOREO en Tiempo Real**:
   - **Tarjeta Destacada del Último Movimiento Reportado**: Comando, código real, unidad monitoreada, fecha verificada (`DD/MM/YYYY`), hora local en formato 12h (`HH:MM:SS a. m./p. m.`), origen real del comando (**Joystick**, **Botón táctil**, **Visión CV**, **Sensores · Inclinación/Cabina/Sacudida**, **Paro prioritario** o **Cliente externo**) y distinción entre persistencia en RDS (`REST`), evento en vivo (`WSS`) y pasos internos de `DEMO`.
   - **Tabla Dinámica de los 10 Movimientos Individuales Más Recientes**: Ordenada del más reciente al más antiguo, deduplicada por `id_historial`, con etiquetas diferenciadas por origen visibles en PC y móvil, y aislada por unidad y propietario.

3. **Módulo de ADMINISTRACIÓN Comercial Multiusuario**:
   - **Dashboard Comercial**: Métricas en vivo de modelos comerciales, unidades físicas, unidades vendidas, unidades en exhibición, clientes compradores y secuencias DEMO.
   - **Inventario de Modelos y Unidades Físicas (CRUD)**: Separación entre **Modelo Comercial** y **Unidad Física** con código de serie único (`EXC-001`, `EXH-002`), estado comercial (`DISPONIBLE`, `VENDIDO`, `EXHIBICION`, `INACTIVO`) y asignación/reasignación de propietario con revocación inmediata.
   - **Clientes Compradores y «Mis Vehículos»**: Alta de compradores y panel para que cada cliente consulte exclusivamente sus unidades y autorice o revoque el permiso de **Soporte Operativo del Administrador**.
   - **Editor Visual de Demos**: Diseñador interactivo para crear, editar, agregar, quitar y reordenar pasos (`▲/▼`) con validación de duración (`300–15000 ms`) y pausa (`0–10000 ms`), persistiendo en Amazon RDS.
   - **Catálogo Público «Prueba Nuestros Vehículos IoT» (Invitados)**: Reserva temporal exclusiva (`180 s`) sobre unidades de exhibición con cuenta regresiva en vivo, bloqueo `HTTP 409 Conflict` ante intentos simultáneos, comandos restringidos y detención segura al finalizar.
   - **Bitácora de Auditoría y Seguridad**: Registro persistente en RDS de inicios de sesión, altas, asignaciones, edición de demos, reservas de invitados y rechazos `401 / 403 / 409`.

4. **Módulo de VISIÓN CV · Reconocimiento Bimanual de Gestos (Práctica 5.1)**:
   - **MediaPipe Hand Landmarker (`@mediapipe/tasks-vision@0.10.14`)**: Detección local en navegador (`VIDEO`, `numHands: 2`) de **21 puntos anatómicos por mano** con superposición Canvas alineada y procesamiento 100 % local (el video nunca se transmite a la nube).
   - **Geometría pura (`gesture-engine.js`)**: Vector `0 → 9` con calibración neutral, zona muerta e histéresis, ángulos PIP/MCP de dedos, razón normalizada de pinza `4–8 / 0–9` y control bimanual (Mano Izquierda = tracción direccional; Mano Derecha = mecanismos como garra, cabina, luz, sonido y velocidad; **Ambos puños = `DETENER` inmediato**).
   - **Máquina de estados y seguridad (`command-controller.js`)**: Estados `DESARMADO`, `LOCAL`, `ARMADO`, `ENVIANDO` y `ERROR`. Inicia siempre **desarmado** en **Modo Simulación Local**, filtra estabilidad (`250 ms`) y pérdida/conflicto (`200 ms`), bloquea ráfagas duplicadas, ignora respuestas HTTP tardías tras `STOP` y desarma enviando `DETENER` al cambiar de pestaña, cambiar de unidad, perder `WSS` o cerrar cámara.
   - **Pruebas unitarias sintéticas**: Disponibles en `./tests/run-tests.html` para verificar landmarks sintéticos, lateralidad invertida, gestos ambiguos/conflicto y máquina temporal sin cámara.

5. **Módulo de SENSORES · Electrónica Sensorial del Teléfono (Práctica 5.2)**:
   - **Lectura Inercial Segura (`sensor-manager.js`)**: Utiliza `DeviceOrientationEvent` (`alpha`, `beta`, `gamma` en grados) y `DeviceMotionEvent` (`acceleration` sin gravedad en m/s², o estimación de gravedad validada como respaldo), solicitando permisos explícitos (`requestPermission`) en iOS 13+ desde botón y retirando listeners al desactivar.
   - **Motores Puros sin DOM (`orientation-engine.js` y `shake-engine.js`)**: Normalización de pantalla, calibración neutral, normalización circular `359° ↔ 0°` en `alpha`, suavizado exponencial, zona muerta (`10°` orugas / `15°` cabina), histéresis (`4°`), estabilidad (`250 ms`), proyección de aceleración lineal al eje vertical del mundo (`Z mundo`) y detección de sacudida vertical (`≥ 5 m/s²`, ventana frenado `100–300 ms`, bloqueo `800 ms` sin doble conteo y pulso simulado `500 ms` + `DETENER` automático).
   - **Control Seguro (`sensor-controller.js`)**: Inicia siempre **DESARMADO** en **Modo Simulación Local**, exige **posición neutral** y **habilitación mantenida** (*deadman switch*) para operar en AWS, desarma enviando `DETENER` al soltar, ocultar pantalla, detectar datos obsoletos (`> 500 ms`), cambiar de pestaña/unidad o perder `WSS`, e incluye un **Simulador de Escritorio estrictamente SOLO LOCAL** y controles táctiles para los mecanismos restantes (`Luz`, `Sonido`, `Velocidad`).
   - **Compatibilidad Android / iOS**: Requiere **HTTPS** (GitHub Pages). En Android Chrome/Edge/Brave los sensores inerciales se habilitan al pulsar *Activar Sensores*; en iOS Safari 13+ solicita autorización explícita de movimiento y orientación desde el botón. Las pruebas unitarias sintéticas de la práctica 5.1 y 5.2 se ejecutan juntas en `./tests/run-tests.html`.

6. **Módulo de VOZ IA · Control por Voz en Lenguaje Natural (Práctica 5.3)**:
   - **Captura Segura de Audio (`audio-manager.js`)**: `getUserMedia({ audio: true })` + `MediaRecorder` con verificación `isTypeSupported`, onda de audio en Canvas (`AnalyserNode`), tope estricto de **8 s** y **2 MB**, liberación de pistas al terminar/cancelar, aviso de privacidad y alternativa de **entrada de texto de prueba** si no existe micrófono o se deniega el permiso.
   - **Servicio Auxiliar FastAPI Independiente (`backend_ia_voz/`)**: Expone `GET /voice/health` y `POST /voice/interpret` en `127.0.0.1:8001` detrás de Caddy HTTPS (`/voice/*`) **sin alterar las 21 APIs existentes ni RDS**. Incluye adaptadores intercambiables **Gemini** (`google-genai` multimodal audio → JSON) y **Groq** (`whisper-large-v3-turbo` + chat JSON), límite de peticiones por minuto, validación estricta Pydantic (`valido`, `transcripcion`, `codigo`, `duracion_ms` `500–1000 ms`) y rechazo de negaciones, ambigüedad, órdenes múltiples, SQL y rutas.
   - **Control Seguro (`voice-controller.js` y `voice-validator.js`)**: Estados `DESARMADO`, `GRABANDO`, `INTERPRETANDO`, `PROPUESTA`, `CONFIRMADO` y `ERROR`. La IA solo **propone**; cada orden exige clic explícito en **Confirmar Comando**. El botón **DETENER** (`Esc`) opera directamente sin pasar por IA. Maneja cuotas gratuitas agotadas (`HTTP 429`), desconexión WSS, pulso simulado acotado + `DETENER` y trazabilidad `Voz IA` en **MONITOREO**.

### Tutorial Rápido: Claves Gratuitas y Despliegue del Servicio Auxiliar IA (`backend_ia_voz/`)

1. **Obtener clave gratuita sin habilitar facturación**:
   - **Gemini (AI Studio)**: entra a https://aistudio.google.com/apikey, crea una clave en un proyecto gratuito sin tarjeta ni facturación (`GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`).
   - **Groq (Free Plan)**: entra a https://console.groq.com/keys, crea una clave en Free Plan sin contratar Developer (`GROQ_API_KEY`, `GROQ_STT_MODEL=whisper-large-v3-turbo`, `GROQ_CHAT_MODEL=llama-3.3-70b-versatile`).
2. **Instalar y ejecutar en EC2 (entorno virtual independiente, nunca en GitHub Pages)**:
   ```bash
   cd backend_ia_voz
   python3 -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env   # pega tus claves reales SOLO en EC2 (.env está en .gitignore)
   uvicorn main:app --host 127.0.0.1 --port 8001
   ```
3. **Publicar por HTTPS detrás de Caddy** (ver `backend_ia_voz/Caddyfile.snippet`): redirigir `handle /voice/* { reverse_proxy 127.0.0.1:8001 }` y recargar `sudo systemctl reload caddy`.
4. **Probar localmente**: `http://127.0.0.1:8001/docs` y `python test_voice_service.py`. Si ocurre `HTTP 429`, la interfaz notifica cuota gratuita agotada sin activar pagos.

---

## 2. Modelo de Roles y Autorización por Recurso (RBAC + BOLA/IDOR)

| Rol Comercial | Modo de Autenticación | Permisos y Restricciones Verificadas en FastAPI |
| :--- | :--- | :--- |
| **ADMINISTRADOR** *(Empresa)* | Correo y contraseña (`Bearer Token` HMAC-SHA256) | Gestiona Dashboard, modelos, unidades, clientes, asignaciones, demos de fábrica y auditoría. Solo puede enviar comandos a unidades **VENDIDAS** si el comprador tiene activo `soporte_autorizado = 1`. |
| **USUARIO** *(Comprador Titular)* | Correo y contraseña (`Bearer Token` HMAC-SHA256) | Opera, monitorea y crea demos privadas únicamente sobre sus unidades asignadas. Recibe `403 Forbidden` si intenta consultar u operar unidades ajenas (`BOLA/IDOR`) o entrar al Dashboard administrativo. |
| **INVITADO** *(Prospecto)* | Acceso público / Reserva temporal (`GUEST Token`) | Por defecto al entrar al enlace público: explora el catálogo de exhibición y solicita una sesión temporal exclusiva (`180 s`) sobre unidades en estado `EXHIBICION`. Recibe `403 Forbidden` en unidades vendidas, comandos avanzados o rutas administrativas. |

---

## 3. Diagrama Entidad-Relación (`vehiculo_iot`)

```mermaid
erDiagram
    MODELOS_VEHICULO ||--o{ VEHICULOS : "define"
    USUARIOS ||--o{ VEHICULOS : "es_propietario"
    VEHICULOS ||--o{ COMANDOS : "soporta"
    VEHICULOS ||--|| ESTADO_VEHICULO : "reporta"
    VEHICULOS ||--o{ HISTORIAL_COMANDOS : "registra"
    VEHICULOS ||--o{ DEMOS : "ejecuta"
    USUARIOS ||--o{ DEMOS : "crea"
    DEMOS ||--o{ DEMO_MOVIMIENTOS : "contiene"
    COMANDOS ||--o{ DEMO_MOVIMIENTOS : "acciona"
    VEHICULOS ||--o{ SESIONES_INVITADO : "reserva_exhibicion"
    USUARIOS ||--o{ AUDITORIA_EVENTOS : "genera"
```

---

## 4. Estructura Modular del Proyecto

```text
├── index.html                  # Interfaz integrada: CONTROL | MONITOREO | ADMIN | VISIÓN CV | SENSORES | VOZ IA
├── README.md                   # Documentación técnica integral del sistema y tutorial Gemini/Groq
├── backend_ia_voz/             # Servicio auxiliar FastAPI independiente (Práctica 5.3, puerto 8001 detrás de Caddy)
│   ├── main.py                 # POST /voice/interpret + GET /voice/health (CORS, rate limit, 2 MB, 8 s, MIME)
│   ├── providers.py            # Adaptadores intercambiables Gemini (google-genai) y Groq (Whisper + Chat JSON)
│   ├── schemas.py              # Validación estricta Pydantic (catálogo, 500-1000 ms, negaciones, múltiples, SQL)
│   ├── requirements.txt        # Dependencias Python del servicio auxiliar
│   ├── .env.example            # Plantilla de variables sin valores reales (.env ignorado en Git)
│   ├── Caddyfile.snippet       # Configuración de proxy inverso HTTPS (/voice/* -> 127.0.0.1:8001)
│   └── test_voice_service.py   # Pruebas unitarias locales de validación Pydantic y seguridad
├── tests/
│   ├── gesture-engine.test.js  # Pruebas sintéticas Práctica 5.1 (21 landmarks y filtro temporal)
│   ├── sensor-engine.test.js   # Pruebas sintéticas Práctica 5.2 (cruce 359°/0°, sacudida, deadman)
│   ├── voice-engine.test.js    # Pruebas sintéticas Práctica 5.3 (JSON inválido, negación, confirmación, STOP)
│   └── run-tests.html          # Ejecutor visual en navegador de las pruebas sintéticas 5.1 + 5.2 + 5.3
└── assets/
    ├── favicon.svg             # Icono vectorial del sistema
    ├── css/
    │   └── style.css           # Diseño Industrial Cockpit (100dvh Zero-Scroll responsivo)
    └── js/
        ├── app.js              # Orquestador general: 6 vistas, control exclusivo y sesión WSS compartida
        ├── api.js              # Cliente HTTP Fetch (Bearer token, X-Session-Role y rutas REST)
        ├── ws.js               # Cliente WebSocket compartido con cambio dinámico de unidad y eventos de caída
        ├── admin.js            # Módulo de Administración, Roles, CRUD, Editor de Demos y Auditoría
        ├── monitoring.js       # Tarjeta de último movimiento, tabla de 10 registros y etiquetas de origen (incl. Voz IA)
        ├── datetime.js         # Conversión de marcas temporales UTC de Amazon RDS a hora local 12h
        ├── joystick.js         # Controlador del joystick virtual (Pointer Events + teclado)
        ├── ui.js               # Renderizado de controles táctiles (press-and-hold RC), pestañas, alertas e indicadores
        ├── vision.js           # Controlador de la vista VISIÓN CV (5.1), Canvas 21 puntos y trazabilidad REST/WSS
        ├── vision-config.js    # URLs fijadas de MediaPipe 0.10.14, umbrales geométricos y catálogo de gestos
        ├── camera.js           # Captura segura getUserMedia (solo video) y liberación de tracks
        ├── hand-tracker.js     # Wrapper de HandLandmarker (modo VIDEO, numHands: 2, GPU->CPU fallback)
        ├── gesture-engine.js   # Motor geométrico puro sin DOM (vector 0→9, ángulos, pinza 4–8/0–9, conflictos)
        ├── command-controller.js # Máquina de estados segura CV (250 ms estabilidad / 200 ms pérdida / STOP)
        ├── sensors.js          # Controlador de la vista SENSORES (5.2), teléfono 3D, brújula, simulador PC y consola
        ├── sensor-config.js    # Umbrales sensoriales (10°/15°, 250 ms, 5 m/s², 800 ms bloqueo, 500 ms pulso)
        ├── sensor-manager.js   # Lectura segura DeviceOrientation/DeviceMotion, permisos iOS y estimador de gravedad
        ├── orientation-engine.js # Motor puro de orientación (normalización 359°/0°, zona muerta, histéresis, conflictos)
        ├── shake-engine.js     # Motor puro de sacudida vertical proyectada al eje Z del mundo (sin doble conteo)
        ├── sensor-controller.js # Máquina de estados segura sensorial con habilitación mantenida (deadman)
        ├── voice.js            # Controlador de la vista VOZ IA (5.3), onda, propuesta JSON, confirmación y consola
        ├── voice-config.js     # Configuración IA por voz (límites 8 s / 2 MB, estados y catálogo de frases)
        ├── audio-manager.js    # Captura getUserMedia/MediaRecorder + waveform Canvas + liberación estricta
        ├── ai-client.js        # Cliente Fetch FormData hacia /voice/interpret y /voice/health (latencia y 429)
        ├── voice-validator.js  # Validador puro de JSON IA e intérprete local de pruebas (negación/múltiples/SQL)
        ├── voice-controller.js # Máquina de estados determinista (confirmación explícita y STOP directo sin IA)
        ├── twin-config.js      # Práctica 5.4: medidas 1:64 «970 TOP», límites angulares, nodos estables y catálogo
        ├── twin-model.js       # Modelo 3D PBR articulado Three.js (orugas, cabina FOPS, pistones telescópicos, 5 dientes)
        ├── twin-motion.js      # Motor cinemático puro (diferencial v=(vR+vL)/2, ω=(vR-vL)/L, topes y duración acotada)
        ├── twin-sync.js        # Sincronización DEMO/REAL (WSS-only en REAL, deduplicación, latencia y sin replay)
        └── twin.js             # Visor Three.js 360°, 6 vistas, FPS, pantalla completa, inspección articular y Prueba D
├── docs/
│   └── GEMELO_DIGITAL_MEDIDAS_Y_CONTRATOS.md  # Tabla dimensional 1:64 vs. 3D, jerarquía y contratos de las 21 APIs
└── tests/
    ├── run-tests.html          # Suite ejecutable en navegador (Prácticas 5.1 + 5.2 + 5.3 + 5.4)
    └── twin-engine.test.js     # Pruebas unitarias sintéticas de cinemática diferencial, límites y eventos WSS
```

### Práctica 5.4 — Gemelo Digital 3D (`GEMELO 3D`)
- **Réplica articulada 1:64 («970 TOP · TRUCK», Modelo 555-104):** construida en Three.js PBR a escala métrica real (`170 × 45 × 80 mm`) con chasis, orugas continuas con 26 tacos móviles, protector lateral con 4 huecos, corona giratoria de 330° (`±165°`), cabina blanca con jaula protectora FOPS y baliza LED ámbar funcional, brazo cuello de ganso naranja con rotulación `970 TOP` / `TRUCK`, 4 pistones telescópicos sincronizados dinámicamente y cucharón metálico de 5 dientes. Ver [GEMELO_DIGITAL_MEDIDAS_Y_CONTRATOS.md](./docs/GEMELO_DIGITAL_MEDIDAS_Y_CONTRATOS.md).
- **Integración multimodal y seguridad:** centraliza Joystick (4.1), Visión CV (5.1), Sensores (5.2) y Voz IA (5.3) con selección exclusiva y `STOP` al cambiar. Arranca en **DEMO local** sin tráfico hacia AWS; el modo **REAL** exige autorización explícita, conectividad API/WSS y actualiza el modelo únicamente con eventos **WSS** válidos (nunca por clic ni HTTP 200 solo), filtrando vehículo, duplicados, eventos obsoletos y códigos desconocidos, y marcando **pose desconocida sin replay** tras reconexión.
- **Pruebas unitarias sintéticas (5.1–5.4):** abrir `./tests/run-tests.html` en navegador (sin cámara, teléfono, micrófono, hardware físico ni cuota de IA).

---

**Desarrollado por Jesús Sergio Quiroz Guzmán · 2026**
