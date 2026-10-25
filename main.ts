/* =====================================================================
   SEGURIDAD VIAL CON MICRO:BIT — programa del coche (Maqueen + micro:bit v2)
   © 2026 Adrián Bellamy Encinas · PolyForm Noncommercial 1.0.0

   Recibe por Bluetooth (servicio UART) los comandos de la app, uno por línea:
     avanzar, atras, izquierda, derecha, parar, vel0…vel100, bocina, luces,
     seguridad, lucesauto, modo:manual|explorar|carril|crucero|radar,
     tele1 / tele0 (datos de los sensores), brujula (calibrarla girando),
     version, y para los combos de voz:
       m<izq>,<der>   motores a medida (-100 a 100), p. ej. m60,20 = curva a la derecha
       g<grados>,<ms> girar sobre sí mismo esos grados (con la brújula; si no, ese tiempo)
       a<cm>,<ms>     avanzar (o retroceder si es negativo) esos cm (con el ultrasonido; si no, ese tiempo)
   Y manda a la app (una línea cada mensaje):
     F<distancia>,<rumbo>,<línea>,<motor izq>,<motor der>   ~10 veces por segundo
     S<acel x>,<acel y>,<acel z>,<luz>,0,<temperatura>,<estado>   1 vez por segundo
     M<modo> · E<suceso> (freno, choque, borde, hecho…) · listo · V3 (versión)

   ANTES DE DESCARGARLO (si no, el móvil no podrá conectar):
   rueda dentada ⚙ → Configuración del proyecto →
   «No Pairing Required: Anyone can connect via Bluetooth» → Guardar.

   Sin móvil: botón A = piloto automático · botón B = parar ·
   tocar el logo = bocina.

   Extensiones: bluetooth y datalogger (la de la caja negra; además le dice
   a MakeCode que el programa es solo para micro:bit V2, que es la que tiene
   memoria para todo esto). La de "maqueen" ya no hace falta: el coche se
   maneja directamente (ver "El Maqueen por dentro").

   Pantalla: símbolo de Bluetooth = esperando al móvil · ✔ = conectado y
   parado · flecha = dirección · A = autopiloto · L = sigue la línea ·
   C = crucero · R = radar.
   ===================================================================== */

// ---------- Ajustes ----------
let distanciaFreno = 15     // cm: frenada de emergencia
let distanciaObstaculo = 25 // cm: el piloto automático esquiva desde aquí
let distanciaCrucero = 20   // cm: distancia que mantiene el crucero

// ---------- Estado ----------
let modo = "manual"         // manual · explorar · carril · crucero · radar · giro · avance
let velocidad = 60          // 0-100: la manda la app con "velNN"
let movimiento = "parar"    // última orden manual
let motorI = 0              // lo que hace cada motor ahora, de -100 a 100 (%)
let motorD = 0
let cambioMotor = 0         // cuándo cambió por última vez un motor (ms)
let lucesOn = false
let lucesAuto = false
let seguridadOn = false
let conectado = false
let telemetria = false
let saludar = false
let avisos = ""             // mensajes pendientes de mandar a la app
let bocinaPendiente = false
let objetivo = 0            // giro: grados que faltan · avance: distancia a la que parar
let objetivoHasta = 0       // tiempo máximo (o tiempo exacto si no hay sensor)
let objetivoSensor = false  // si se mide con la brújula / el ultrasonido
let sentido = 1
let pantalla = ""
let rumbo = 0               // grados, calculado con la brújula propia (ver leerRumbo)
let distancia = 500         // cm, ya filtrada (mediana de las 3 últimas medidas)
let lectura1 = 500
let lectura2 = 500
let lineaI = 1
let lineaD = 1
let negro = 0               // lo que leen los sensores de línea sobre negro
let ultimaLinea = 1
let fase = 0                // pasos del piloto automático
let faseDesde = 0
let ladoGiro = 1
let despejado = 0
let bordeActivo = true
let vCrucero = 0
let radarDesde = 0
let radarGirado = 0
let radarPrevio = 0
let radarEmpezado = false
let radarSaltar = false
let calibrandoGiro = false
let gX = 0                  // gravedad filtrada (dice qué es "vertical")
let gY = 0
let gZ = 0
let gravedadLista = false
let campoA = 0              // campo magnético horizontal en dos ejes fijos al coche
let campoB = 0
let centroA = 0             // centro del círculo que dibuja el campo al girar
let centroB = 0
let minA = 0
let maxA = 0
let minB = 0
let maxB = 0
let brujulaCalibrada = false
let accX = 0
let accY = 0
let accZ = 0
let hayChoque = false
let atascoDesde = 0
let atascoDistancia = 0
let parpadeo = false
let contador = 0

// ---------- El Maqueen por dentro (sin extensión) ----------
// Lo mismo que hace la extensión "maqueen" de DFRobot, escrito aquí para que
// el programa ocupe poco (y quepa también en la micro:bit V1):
//   motores: chip en el bus I2C, dirección 0x10 (registro 0 = izquierdo, 2 = derecho)
//   ultrasonidos: disparo en P1 y eco en P2 · línea: P13 y P14 · faros: P8 y P12
function motorDirecto(registro: number, p: number) {
    let buf = pins.createBuffer(3)
    buf[0] = registro
    buf[1] = 0
    if (p < 0) {
        buf[1] = 1
    }
    buf[2] = pwm(Math.abs(p))
    pins.i2cWriteBuffer(16, buf)
}

function ultrasonidos(): number {
    let t = 0
    if (pins.digitalReadPin(DigitalPin.P2) == 0) {
        pins.digitalWritePin(DigitalPin.P1, 0)
        pins.digitalWritePin(DigitalPin.P1, 1)
        basic.pause(1)
        pins.digitalWritePin(DigitalPin.P1, 0)
        t = pins.pulseIn(DigitalPin.P2, PulseValue.High, 25000)
    } else {
        pins.digitalWritePin(DigitalPin.P1, 1)
        pins.digitalWritePin(DigitalPin.P1, 0)
        basic.pause(1)
        t = pins.pulseIn(DigitalPin.P2, PulseValue.Low, 25000)
    }
    if (t <= 0) {
        return 500
    }
    return Math.round(t / 58)
}

// ---------- Motores ----------
// La app manda la velocidad de 0 a 100 y los motores van de 0 a 255.
// Por debajo de 45 no tienen fuerza para mover el coche: 1-100 va de 45 a 255.
function pwm(p: number): number {
    if (p <= 0) {
        return 0
    }
    return Math.round(Math.map(Math.min(p, 100), 1, 100, 45, 255))
}

// Pone los dos motores (de -100 a 100). Solo escribe cuando cambian,
// salvo la orden de parar, que se repite siempre por seguridad.
function motores(izq: number, der: number) {
    izq = Math.constrain(Math.round(izq), -100, 100)
    der = Math.constrain(Math.round(der), -100, 100)
    if (izq != motorI || der != motorD) {
        cambioMotor = input.runningTime()
    }
    if (izq != motorI || izq == 0) {
        motorDirecto(0, izq)
    }
    if (der != motorD || der == 0) {
        motorDirecto(2, der)
    }
    motorI = izq
    motorD = der
}

// Órdenes del mando (modo manual).
function mover(accion: string) {
    let v = velocidad
    movimiento = accion
    if (accion == "avanzar") {
        motores(v, v)
    } else if (accion == "atras") {
        motores(0 - v, 0 - v)
    } else if (accion == "izquierda") {
        motores(0 - v, v)
    } else if (accion == "derecha") {
        motores(v, 0 - v)
    } else {
        movimiento = "parar"
        motores(0, 0)
    }
}

// ---------- Caja negra ----------
// Como en los coches: guarda en la memoria de la micro:bit cada suceso del
// viaje (segundos desde que se encendió, suceso, distancia y modo). Para
// verlo: conecta la micro:bit al ordenador y abre MY_DATA.HTM.
// (Se apunta en una lista y lo escribe su propio bucle: escribir en la memoria
// tarda un poco y así nunca retrasa la conducción.)
let cajaPendiente: string[] = []
function cajaNegra(suceso: string) {
    if (cajaPendiente.length < 20) {
        cajaPendiente.push(suceso)
    }
}

// Los mensajes a la app se guardan aquí y los manda un solo bucle,
// así nunca se mezclan dos mensajes a medias. Los sucesos también van a la caja negra.
function avisar(texto: string) {
    if (texto.charAt(0) == "E" && texto != "Ehecho") {
        cajaNegra(texto.substr(1, 20))
    }
    if (conectado) {
        if (avisos.length > 200) {
            avisos = ""
        }
        avisos = "" + avisos + texto + "\n"
    }
}

function cambiarModo(nuevo: string) {
    if (nuevo == modo) {
        return
    }
    modo = nuevo
    fase = 0
    faseDesde = input.runningTime()
    vCrucero = 0
    movimiento = "parar"
    motores(0, 0)
    if (modo == "carril") {
        // Calibración automática: se pone el coche encima de la línea al activar el modo.
        if (lineaI == lineaD) {
            negro = lineaI
        }
    }
    if (modo == "explorar") {
        // Si ya empieza sobre suelo oscuro, no puede usar los sensores de abajo como "borde".
        bordeActivo = !(lineaI == negro || lineaD == negro)
        atascoDesde = input.runningTime()
        atascoDistancia = distancia
    }
    if (modo == "radar") {
        radarEmpezado = false
    }
    cajaNegra("modo " + modo)
    avisar("M" + modo)
}

// ---------- Brújula propia ----------
// En el Maqueen la micro:bit va de pie, y la brújula de serie solo va bien
// en horizontal (y obliga a calibrarla con un juego). Así que el rumbo se
// calcula con vectores, valga la postura que valga:
//  1) la gravedad (acelerómetro, filtrada) dice qué es "vertical";
//  2) el campo magnético se proyecta en el plano horizontal, en dos ejes
//     fijos al coche: A (hacia delante) y B (hacia un lado);
//  3) rumbo = ángulo de esa proyección (atan2).
// Los imanes de los motores desplazan el campo: al girar sobre sí mismo
// dibuja un círculo descentrado. Se mide ese círculo y se resta su centro.
function leerRumbo() {
    let ax = input.acceleration(Dimension.X)
    let ay = input.acceleration(Dimension.Y)
    let az = input.acceleration(Dimension.Z)
    if (!(gravedadLista)) {
        gX = ax
        gY = ay
        gZ = az
        gravedadLista = true
    } else {
        gX += (ax - gX) * 0.05
        gY += (ay - gY) * 0.05
        gZ += (az - gZ) * 0.05
    }
    let n = Math.sqrt(gX * gX + gY * gY + gZ * gZ)
    if (n < 300) {
        return
    }
    let ux = gX / n
    let uy = gY / n
    let uz = gZ / n
    // eje "delante": el de la micro:bit más horizontal (Z si va de pie, Y si va tumbada)
    let rx = 0
    let ry = 0
    let rz = 0
    if (Math.abs(uz) < Math.abs(uy)) {
        rx = 0 - uz * ux
        ry = 0 - uz * uy
        rz = 1 - uz * uz
    } else {
        rx = 0 - uy * ux
        ry = 1 - uy * uy
        rz = 0 - uy * uz
    }
    let rn = Math.sqrt(rx * rx + ry * ry + rz * rz)
    rx = rx / rn
    ry = ry / rn
    rz = rz / rn
    // eje "lado" = vertical × delante
    let sx = uy * rz - uz * ry
    let sy = uz * rx - ux * rz
    let sz = ux * ry - uy * rx
    let mx = input.magneticForce(Dimension.X)
    let my = input.magneticForce(Dimension.Y)
    let mz = input.magneticForce(Dimension.Z)
    campoA = mx * rx + my * ry + mz * rz
    campoB = mx * sx + my * sy + mz * sz
    // (positivo = giro a la derecha; si en algún montaje sale al revés, la app lo detecta y lo corrige)
    rumbo = Math.round((Math.atan2(campoB - centroB, campoA - centroA) * 57.29578 + 720) % 360)
}

// ---------- Sensores ----------
// Ultrasonidos con la mediana de las 3 últimas medidas: una lectura falsa suelta
// (un eco raro) no cuenta, pero un obstáculo de verdad aparece en la siguiente.
function medirDistancia() {
    let d = ultrasonidos()
    let a = d
    let b = lectura1
    let c = lectura2
    lectura2 = lectura1
    lectura1 = d
    distancia = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c))
}

// Choque: un cambio brusco de aceleración (en los 3 ejes, porque la micro:bit
// va de pie) mientras los motores van a ritmo constante (al arrancar o frenar
// también hay cambios, por eso se ignoran 0,4 s).
function detectarChoque() {
    let x = input.acceleration(Dimension.X)
    let y = input.acceleration(Dimension.Y)
    let z = input.acceleration(Dimension.Z)
    let salto = Math.max(Math.abs(x - accX), Math.max(Math.abs(y - accY), Math.abs(z - accZ)))
    accX = x
    accY = y
    accZ = z
    if (salto > 1500 && (motorI != 0 || motorD != 0) && modo != "radar" && modo != "giro" && input.runningTime() - cambioMotor > 400) {
        hayChoque = true
    }
}

// Atascado: los motores empujan hacia delante pero la distancia no cambia.
function atascado(): boolean {
    let ahora = input.runningTime()
    if (distancia >= 150 || Math.abs(distancia - atascoDistancia) > 3 || motorI <= 0 || motorD <= 0) {
        atascoDesde = ahora
        atascoDistancia = distancia
        return false
    }
    return ahora - atascoDesde > 1800
}

// ---------- Modos automáticos ----------
// Piloto automático: avanza, frena suave al acercarse, y si encuentra un
// obstáculo, un borde/línea negra, un choque o se atasca: marcha atrás y
// gira hasta ver hueco.
function explorar() {
    let ahora = input.runningTime()
    let t = ahora - faseDesde
    if (fase == 0) {
        let v = velocidad * Math.constrain((distancia - distanciaObstaculo) / 40, 0.4, 1)
        motores(v, v)
        let motivo = ""
        if (distancia < distanciaObstaculo) {
            motivo = "obstaculo"
        } else if (bordeActivo && (lineaI == negro || lineaD == negro)) {
            motivo = "borde"
        } else if (hayChoque) {
            motivo = "choque"
        } else if (atascado()) {
            motivo = "atasco"
        }
        if (motivo != "") {
            avisar("E" + motivo)
            hayChoque = false
            fase = 1
            faseDesde = ahora
            motores(-55, -55)
        }
    } else if (fase == 1) {
        // marcha atrás un momento
        if (t > 450) {
            fase = 2
            faseDesde = ahora
            despejado = 0
            if (randint(0, 2) == 0) {
                ladoGiro = 0 - ladoGiro
            }
            motores(50 * ladoGiro, -50 * ladoGiro)
        }
    } else {
        // gira hasta ver hueco dos veces seguidas
        if (distancia > distanciaObstaculo + 25) {
            despejado += 1
        } else {
            despejado = 0
        }
        if (despejado >= 2 && t > 300 || t > 3000) {
            fase = 0
            faseDesde = ahora
            hayChoque = false
            atascoDesde = ahora
            atascoDistancia = distancia
        }
    }
}

// Sigue una línea negra (como el "mantener carril" de un coche) y además
// frena si hay algo delante.
function carril() {
    let v = velocidad
    if (distancia < 50) {
        v = v * Math.constrain((distancia - distanciaFreno) / 35, 0, 1)
    }
    let enI = lineaI == negro
    let enD = lineaD == negro
    if (enI && enD) {
        motores(v, v)
    } else if (enI) {
        motores(v * 0.15, v)
        ultimaLinea = -1
    } else if (enD) {
        motores(v, v * 0.15)
        ultimaLinea = 1
    } else {
        // se ha salido: la busca girando hacia donde la vio por última vez
        let g = Math.max(v * 0.6, 30)
        if (ultimaLinea < 0) {
            motores(0 - g, g)
        } else {
            motores(g, 0 - g)
        }
    }
}

// Crucero adaptativo: va a la velocidad elegida y, si tiene algo delante,
// mantiene 20 cm de distancia (controlador proporcional con suavizado).
function crucero() {
    let objetivo = 0
    if (distancia > 80) {
        objetivo = velocidad
    } else {
        objetivo = Math.constrain((distancia - distanciaCrucero) * 2.5, -40, velocidad)
    }
    if (Math.abs(distancia - distanciaCrucero) < 3) {
        objetivo = 0
    }
    vCrucero += (objetivo - vCrucero) * 0.3
    if (Math.abs(vCrucero) < 8) {
        motores(0, 0)
    } else {
        motores(vCrucero, vCrucero)
    }
}

// Radar 360°: gira despacio sobre sí mismo hasta dar una vuelta completa
// (la cuenta con la brújula) mientras la app dibuja cada medida.
// Si la brújula no está calibrada, antes gira 6 s midiendo el círculo del campo.
function radar() {
    let ahora = input.runningTime()
    if (!(radarEmpezado)) {
        radarEmpezado = true
        radarDesde = ahora
        radarGirado = 0
        radarPrevio = rumbo
        calibrandoGiro = !(brujulaCalibrada)
        minA = campoA
        maxA = campoA
        minB = campoB
        maxB = campoB
        motores(35, -35)
    } else if (calibrandoGiro) {
        minA = Math.min(minA, campoA)
        maxA = Math.max(maxA, campoA)
        minB = Math.min(minB, campoB)
        maxB = Math.max(maxB, campoB)
        if (ahora - radarDesde > 6000) {
            centroA = (minA + maxA) / 2
            centroB = (minB + maxB) / 2
            brujulaCalibrada = true
            calibrandoGiro = false
            radarDesde = ahora
            radarGirado = 0
            radarSaltar = true
            avisar("Ebrujula_ok")
        }
    } else if (radarSaltar) {
        radarSaltar = false
        radarPrevio = rumbo
    } else {
        let d = rumbo - radarPrevio
        if (d > 180) {
            d += -360
        }
        if (d < -180) {
            d += 360
        }
        radarGirado += d
        radarPrevio = rumbo
        if (Math.abs(radarGirado) >= 360 || ahora - radarDesde > 10000) {
            cambiarModo("manual")
            avisar("Eradar")
        }
    }
}

// Girar sobre sí mismo unos grados: cuenta el giro con la brújula (si ya está
// calibrada); si no, gira el tiempo que calculó la app. Al acabar avisa "Ehecho".
function empezarGiro(grados: number, ms: number) {
    cambiarModo("giro")
    sentido = 1
    if (grados < 0) {
        sentido = -1
    }
    objetivo = Math.abs(grados)
    objetivoSensor = brujulaCalibrada
    radarPrevio = rumbo
    if (objetivoSensor) {
        objetivoHasta = input.runningTime() + ms * 3 + 1500
    } else {
        objetivoHasta = input.runningTime() + ms
    }
    motores(45 * sentido, -45 * sentido)
}

function girar() {
    if (objetivoSensor) {
        let d = rumbo - radarPrevio
        if (d > 180) {
            d += -360
        }
        if (d < -180) {
            d += 360
        }
        radarPrevio = rumbo
        objetivo += 0 - Math.abs(d)
    }
    if (objetivoSensor && objetivo <= 3 || input.runningTime() >= objetivoHasta) {
        cambiarModo("manual")
        avisar("Ehecho")
    }
}

// Avanzar (o retroceder) unos cm: si ve algo delante, para cuando la distancia
// ha cambiado esos cm (ultrasonido); si no, avanza el tiempo que calculó la app.
function empezarAvance(cm: number, ms: number) {
    cambiarModo("avance")
    sentido = 1
    if (cm < 0) {
        sentido = -1
    }
    objetivoSensor = distancia < 200 && distancia - cm >= distanciaFreno && distancia - cm < 200
    objetivo = distancia - cm
    if (objetivoSensor) {
        objetivoHasta = input.runningTime() + ms * 2 + 1500
    } else {
        objetivoHasta = input.runningTime() + ms
    }
    motores(velocidad * sentido, velocidad * sentido)
}

function avanzarHasta() {
    let llegado = false
    if (objetivoSensor) {
        llegado = sentido > 0 && distancia <= objetivo || sentido < 0 && distancia >= objetivo
    }
    if (sentido > 0 && distancia < distanciaFreno) {
        avisar("Efreno")
        llegado = true
    }
    if (llegado || input.runningTime() >= objetivoHasta) {
        cambiarModo("manual")
        avisar("Ehecho")
    }
}

// "m60,20": cada motor a lo que diga la app (curvas de los combos de voz).
function motoresDe(texto: string) {
    let coma = texto.indexOf(",")
    if (coma > 0) {
        let izq = parseFloat(texto.substr(0, coma))
        let der = parseFloat(texto.substr(coma + 1, 5))
        if (izq >= -100 && izq <= 100 && der >= -100 && der <= 100) {
            cambiarModo("manual")
            movimiento = "curva"
            if (izq > 0 && der > 0) {
                movimiento = "avanzar"
            }
            motores(izq, der)
        }
    }
}

// "g90,500" y "a50,2000": número antes y después de la coma.
function numeroAntes(texto: string): number {
    let coma = texto.indexOf(",")
    if (coma < 0) {
        return parseFloat(texto)
    }
    return parseFloat(texto.substr(0, coma))
}

function numeroDespues(texto: string): number {
    let coma = texto.indexOf(",")
    if (coma < 0) {
        return 1000
    }
    return parseFloat(texto.substr(coma + 1, 6))
}

function ponerLuces(encendidas: boolean) {
    lucesOn = encendidas
}

function dibujar(estado: string) {
    if (estado == "esperando") {
        basic.showLeds(`
            . . # # .
            # . # . #
            . # # # .
            # . # . #
            . . # # .
            `)
    } else if (estado == "avanzar") {
        basic.showArrow(ArrowNames.North)
    } else if (estado == "atras") {
        basic.showArrow(ArrowNames.South)
    } else if (estado == "izquierda") {
        basic.showArrow(ArrowNames.West)
    } else if (estado == "derecha") {
        basic.showArrow(ArrowNames.East)
    } else if (estado == "explorar") {
        basic.showString("A")
    } else if (estado == "carril") {
        basic.showString("L")
    } else if (estado == "crucero") {
        basic.showString("C")
    } else if (estado == "radar") {
        basic.showString("R")
    } else if (estado == "curva") {
        basic.showIcon(IconNames.Diamond)
    } else {
        basic.showIcon(IconNames.Yes)
    }
}

// ---------- Bluetooth ----------
bluetooth.onBluetoothConnected(function () {
    conectado = true
    saludar = true
})

// Si se corta la conexión el coche se para y todo vuelve a como empieza la app.
bluetooth.onBluetoothDisconnected(function () {
    conectado = false
    telemetria = false
    cambiarModo("manual")
    mover("parar")
    ponerLuces(false)
    lucesAuto = false
    seguridadOn = false
    avisos = ""
})

// Llega un comando de la app. Aquí solo se hacen cosas rápidas: lo lento
// (pantalla, bocina, sensores) va en los bucles "para siempre",
// para que un "parar" nunca tenga que esperar.
bluetooth.onUartDataReceived(serial.delimiters(Delimiters.NewLine), function () {
    let cmd = bluetooth.uartReadUntil(serial.delimiters(Delimiters.NewLine))
    if (cmd == "avanzar" || cmd == "atras" || cmd == "izquierda" || cmd == "derecha" || cmd == "parar") {
        // Tocar el mando quita el piloto automático (como pisar el freno en un coche)
        cambiarModo("manual")
        mover(cmd)
    } else if (cmd.substr(0, 3) == "vel") {
        let n = parseFloat(cmd.substr(3, 3))
        if (n >= 0 && n <= 100) {
            velocidad = Math.round(n)
            if (modo == "manual" && movimiento != "parar") {
                mover(movimiento)
            }
        }
    } else if (cmd == "bocina") {
        bocinaPendiente = true
    } else if (cmd == "luces") {
        lucesAuto = false
        ponerLuces(!(lucesOn))
    } else if (cmd == "lucesauto") {
        lucesAuto = !(lucesAuto)
    } else if (cmd == "seguridad") {
        seguridadOn = !(seguridadOn)
    } else if (cmd == "radar") {
        cambiarModo("radar")
    } else if (cmd.substr(0, 5) == "modo:") {
        let m = cmd.substr(5, 10)
        if (m == "manual" || m == "explorar" || m == "carril" || m == "crucero" || m == "radar") {
            cambiarModo(m)
        }
    } else if (cmd == "tele1") {
        telemetria = true
    } else if (cmd == "tele0") {
        telemetria = false
    } else if (cmd == "brujula") {
        brujulaCalibrada = false
        centroA = 0
        centroB = 0
        cambiarModo("radar")
    } else if (cmd == "version") {
        avisar("V3")
    } else if (cmd.charAt(0) == "m") {
        motoresDe(cmd.substr(1, 12))
    } else if (cmd.charAt(0) == "g") {
        let grados = numeroAntes(cmd.substr(1, 12))
        let ms = numeroDespues(cmd.substr(1, 12))
        if (grados >= -1080 && grados <= 1080 && ms > 0 && ms <= 20000) {
            empezarGiro(grados, ms)
        }
    } else if (cmd.charAt(0) == "a") {
        let cm = numeroAntes(cmd.substr(1, 12))
        let ms2 = numeroDespues(cmd.substr(1, 12))
        if (cm >= -500 && cm <= 500 && ms2 > 0 && ms2 <= 60000) {
            empezarAvance(cm, ms2)
        }
    }
    // La app enseña esto en "Recibido": así sabes que el coche te oye.
    if (saludar) {
        saludar = false
        avisar("listo")
    }
})

// ---------- Sin móvil: botones y logo ----------
input.onButtonPressed(Button.A, function () {
    cambiarModo("explorar")
})
input.onButtonPressed(Button.B, function () {
    cambiarModo("manual")
    mover("parar")
})
input.onLogoEvent(TouchButtonEvent.Pressed, function () {
    bocinaPendiente = true
})
// ---------- Bucle de control: lee los sensores y conduce (~20 veces/s) ----------
basic.forever(function () {
    medirDistancia()
    lineaI = pins.digitalReadPin(DigitalPin.P13)
    lineaD = pins.digitalReadPin(DigitalPin.P14)
    leerRumbo()
    detectarChoque()
    if (modo == "explorar") {
        explorar()
    } else if (modo == "carril") {
        carril()
    } else if (modo == "crucero") {
        crucero()
    } else if (modo == "radar") {
        radar()
    } else if (modo == "giro") {
        girar()
    } else if (modo == "avance") {
        avanzarHasta()
    } else {
        // modo manual: frenada de emergencia y "airbag" si está activada la seguridad
        if (seguridadOn && movimiento == "avanzar" && (distancia < distanciaFreno || hayChoque)) {
            mover("parar")
            bocinaPendiente = true
            if (hayChoque) {
                avisar("Echoque")
            } else {
                avisar("Efreno")
            }
        }
        hayChoque = false
    }
})

// ---------- Bucle de mensajes: datos de los sensores para la app ----------
basic.forever(function () {
    if (conectado && telemetria) {
        let linea = 0
        if (lineaI == negro) {
            linea += 2
        }
        if (lineaD == negro) {
            linea += 1
        }
        bluetooth.uartWriteString("F" + distancia + "," + rumbo + "," + linea + "," + motorI + "," + motorD + "\n")
        contador += 1
        if (contador % 10 == 0) {
            let estado = 0
            if (lucesOn) {
                estado += 1
            }
            if (seguridadOn) {
                estado += 2
            }
            if (lucesAuto) {
                estado += 4
            }
            if (brujulaCalibrada) {
                estado += 8
            }
            bluetooth.uartWriteString("S" + input.acceleration(Dimension.X) + "," + input.acceleration(Dimension.Y) + "," + input.acceleration(Dimension.Z) + "," + input.lightLevel() + ",0," + input.temperature() + "," + estado + "\n")
        }
    }
    if (avisos != "") {
        let texto = avisos
        avisos = ""
        bluetooth.uartWriteString(texto)
    }
    if (modo == "radar") {
        basic.pause(30)
    } else {
        basic.pause(80)
    }
})

// ---------- Bocina y luces ----------
basic.forever(function () {
    if (bocinaPendiente) {
        bocinaPendiente = false
        music.playTone(988, music.beat(BeatFraction.Eighth))
        music.playTone(784, music.beat(BeatFraction.Quarter))
    }
    // Luces automáticas con margen (se encienden con poca luz y se apagan con
    // bastante más), así no parpadean cuando la luz está justo en el límite.
    if (lucesAuto) {
        let luz = input.lightLevel()
        if (!(lucesOn) && luz < 30) {
            ponerLuces(true)
            avisar("Eluces1")
        } else if (lucesOn && luz > 60) {
            ponerLuces(false)
            avisar("Eluces0")
        }
    }
    basic.pause(50)
})

// Faros e intermitentes: con las luces puestas, los dos encendidos; si no,
// parpadea el del lado hacia el que gira.
basic.forever(function () {
    parpadeo = !(parpadeo)
    let izquierdo = false
    let derecho = false
    if (lucesOn) {
        izquierdo = true
        derecho = true
    } else if (motorI < motorD - 20) {
        izquierdo = parpadeo
    } else if (motorD < motorI - 20) {
        derecho = parpadeo
    }
    if (izquierdo) {
        pins.digitalWritePin(DigitalPin.P8, 1)
    } else {
        pins.digitalWritePin(DigitalPin.P8, 0)
    }
    if (derecho) {
        pins.digitalWritePin(DigitalPin.P12, 1)
    } else {
        pins.digitalWritePin(DigitalPin.P12, 0)
    }
    basic.pause(300)
})

// ---------- Caja negra: escribe los sucesos pendientes ----------
basic.forever(function () {
    if (cajaPendiente.length > 0) {
        let suceso = cajaPendiente.shift()
        datalogger.log(datalogger.createCV("suceso", suceso), datalogger.createCV("distancia", distancia), datalogger.createCV("modo", modo))
    }
    basic.pause(200)
})

// ---------- Pantalla: dibuja el estado solo cuando cambia ----------
basic.forever(function () {
    let estado = modo
    if (modo == "giro") {
        estado = "derecha"
        if (sentido < 0) {
            estado = "izquierda"
        }
    } else if (modo == "avance") {
        estado = "avanzar"
        if (sentido < 0) {
            estado = "atras"
        }
    } else if (modo == "manual") {
        estado = movimiento
        if (!(conectado)) {
            estado = "esperando"
        }
    }
    if (estado != pantalla) {
        pantalla = estado
        dibujar(estado)
    }
    basic.pause(50)
})

// ---------- Al iniciar ----------
bluetooth.startUartService()
datalogger.includeTimestamp(FlashLogTimeStampFormat.Seconds)
datalogger.setColumnTitles("suceso", "distancia", "modo")
datalogger.onLogFull(function () {
    datalogger.deleteLog(datalogger.DeleteType.Fast)
})
motorDirecto(0, 0)
motorDirecto(2, 0)
