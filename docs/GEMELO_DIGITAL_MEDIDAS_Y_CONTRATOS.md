# Gemelo Digital 3D (Práctica 5.4) — Tabla de Medidas, Cinemática y Contratos Reales

**Unidad de referencia:** Mini Excavadora RC escala `1:64`, Modelo `555-104` (**«970 TOP · TRUCK»**), rotación de torreta 330°, 11 canales, baliza LED ámbar en techo de cabina y cucharón metálico de 5 dientes.

> **Declaración explícita de supuestos (Punto 3.2 y Prompt Maestro):** Al no contar físicamente con el vehículo al momento de la construcción inicial, las cotas base (`170 × 45 × 80 mm`) y detalles visuales se obtuvieron de la ficha comercial y fotografías de referencia del modelo exacto `1:64 555-104` («970 TOP · TRUCK»). Las pruebas físicas en modo `REAL` quedan desarmadas por defecto y sujetas a verificación con vernier, parada local y watchdog en hardware antes de operar el vehículo real.

---

## 1. Tabla Dimensional (Referencia 1:64 vs. Modelo Virtual Three.js · Prueba A)

| Componente | Referencia 1:64 (mm) | Modelo Virtual 3D (mm) | Error Relativo (%) | Detalle Visual / Mecánico |
|---|---:|---:|---:|---|
| Longitud total (pose estándar) | 170.0 | 168.5 | 0.88 % | Chasis + brazo en posición media |
| Ancho total (orugas) | 45.0 | 45.0 | 0.00 % | Separación 34 mm + 2 × 5.5 mm |
| Altura total (a techo/brazo) | 80.0 | 79.2 | 1.00 % | Desde suelo `Y = 0` hasta codo superior |
| Longitud de oruga | 72.0 | 72.0 | 0.00 % | Banda continua goma + 26 tacos animados |
| Altura de oruga | 17.0 | 17.0 | 0.00 % | Rueda tensora delantera + motriz trasera + 4 ranuras laterales |
| Separación entre centros de oruga | 34.0 | 34.0 | 0.00 % | Parámetro $L = 0.034\text{ m}$ en $\omega = (v_R - v_L)/L$ |
| Plataforma / contrapeso superior | 64.0 | 64.0 | 0.00 % | Naranja construcción, franja gris carbón, rotulación `970 TOP` |
| Cabina blanca izquierda | 25.0 | 25.0 | 0.00 % | Carcasa blanca, vidrio tintado, jaula FOPS 4 barrotes, baliza LED |
| Brazo principal (pasador a pasador) | 74.0 | 74.0 | 0.00 % | Cuello de ganso naranja, logo rojo `TRUCK`, 2 pistones inferiores |
| Brazo secundario (pasador a pasador) | 46.0 | 46.0 | 0.00 % | Pistón superior telescópico + bieleta negra H |
| Cucharón metálico (5 dientes) | 28.0 | 28.0 | 0.00 % | Aleación gris cepillada PBR (`metalness: 0.78`) + 5 dientes |

Todos los errores dimensionales se mantienen por debajo del **1.00 %** (muy por debajo del objetivo orientativo del 5 %).

---

## 2. Jerarquía Cinemática y Límites Angulares Seguros (Puntos 5 y 6)

```text
excavator_root
 └── chassis (traslación X/Z + rumbo Y diferencial)
      ├── track_left (x = +0.017 m · banda + ruedas independientes vL)
      ├── track_right (x = -0.017 m · banda + ruedas independientes vR)
      └── turret_pivot (y = +0.0185 m · rotación local Y: [-165°, +165°])
           ├── cab (cabina blanca + jaula FOPS + cab_beacon_light)
           ├── pistones telescópicos (2 brazo, 1 secundario, 1 cucharón)
           └── boom_pivot (pasador frontal · rotación local X: [-25°, +32°])
                └── stick_pivot (punta de brazo · rotación local X: [-60°, +31°])
                     └── bucket_pivot (punta secundario · rotación local X: [-67°, +44°])
```

| Nodo estable | Eje local | Pose inicial | Mínimo seguro | Máximo seguro | Velocidad base |
|---|---|---:|---:|---:|---:|
| `turret_pivot` | `Y` | `0°` | `-165°` | `+165°` | `1.15 rad/s` |
| `boom_pivot` | `X` | `+9°` (`0.16 rad`) | `-25°` (`-0.44 rad`) | `+32°` (`+0.56 rad`) | `0.68 rad/s` |
| `stick_pivot` | `X` | `-18°` (`-0.32 rad`) | `-60°` (`-1.05 rad`) | `+31°` (`+0.55 rad`) | `0.85 rad/s` |
| `bucket_pivot` | `X` | `-14°` (`-0.24 rad`) | `-67°` (`-1.18 rad`) | `+44°` (`+0.78 rad`) | `1.20 rad/s` |

---

## 3. Catálogo Real de 12 Comandos y Contratos AWS EC2 / WSS

- **API HTTPS / Swagger:** `https://api-iot-sergio.duckdns.org` (21 APIs FastAPI intactas + servicio auxiliar `/voice/*`)
- **WebSocket WSS:** `wss://api-iot-sergio.duckdns.org/ws/vehiculo/{id}`
- **Semántica de eventos:** `NUEVO_MOVIMIENTO` / `MOVIMIENTO_DEMO` representan **aceptación replicada en la nube** (pose estimada sin sensores físicos); solo un futuro evento `TELEMETRIA` con sensores reales se clasificaría como telemetría medida.

| ID | Comando Real | Articulación / Mecanismo | Duración acotada | Comportamiento seguro |
|---:|---|---|---:|---|
| 1 | `Avanzar` | `track_left` + `track_right` (`+v`, `+v`) | `1100 ms` | Paro automático al vencer plazo o STOP |
| 2 | `Retroceder` | `track_left` + `track_right` (`-v`, `-v`) | `1100 ms` | Paro automático al vencer plazo o STOP |
| 3 | `Cabina Izquierda` | `turret_pivot` (`+Y`) | `950 ms` | Detención al tope `+165°`, plazo o STOP |
| 4 | `Cabina Derecha` | `turret_pivot` (`-Y`) | `950 ms` | Detención al tope `-165°`, plazo o STOP |
| 5 | `Girar Derecha` | Diferencial (`+vL`, `-vR`, $\omega < 0$) | `900 ms` | Paro automático al vencer plazo o STOP |
| 6 | `Girar Izquierda` | Diferencial (`-vL`, `+vR`, $\omega > 0$) | `900 ms` | Paro automático al vencer plazo o STOP |
| 7 | `Bajar Garra` | `boom_pivot` + `stick_pivot` + `bucket_pivot` | `950 ms` | Descenso coordinado con topes mecánicos |
| 8 | `Subir Garra` | `boom_pivot` + `stick_pivot` + `bucket_pivot` | `950 ms` | Elevación coordinada con topes mecánicos |
| 9 | `Luz` | `cab_beacon_light` (emissive + PointLight) | `500 ms` | Alterna baliza LED ámbar en techo |
| 10 | `Sonido` | Onda visual en cabina + pulso WebAudio | `650 ms` | Señal acústica breve sin movimiento |
| 11 | `Velocidad` | Multiplicador `0.7× / 1.0× / 1.45×` | `500 ms` | Cambia escala de velocidades en cinemática |
| 13 | `Detener` | Paro prioritario total | `0 ms` | Velocidades a 0; solicita STOP físico en REAL |
