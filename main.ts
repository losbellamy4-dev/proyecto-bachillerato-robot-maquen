/* =====================================================================
   SEGURIDAD VIAL CON MICRO:BIT — programa del coche (Maqueen + micro:bit v2)
   © 2026 Adrián Bellamy Encinas · PolyForm Noncommercial 1.0.0

   Recibe por Bluetooth (servicio UART) los comandos de la app, uno por línea:
     avanzar, atras, izquierda, derecha, parar, vel0…vel100, bocina, luces,
     seguridad, lucesauto, modo:manual|explorar|carril|crucero|radar,
     tele1 / tele0 (datos de los sensores) y brujula (volver a calibrarla girando).
   Y manda a la app (una línea cada mensaje):
     F<distancia>,<rumbo>,<línea>,<motor izq>,<motor der>   ~10 veces por segundo
     S<acel x>,<acel y>,<acel z>,<luz>,<sonido>,<temperatura>,<estado>   1 vez por segundo
     M<modo>   cuando cambia de modo · E<suceso> (freno, choque, borde…) · listo

   ANTES DE DESCARGARLO (si no, el móvil no podrá conectar):
   rueda dentada ⚙ → Configuración del proyecto →
   «No Pairing Required: Anyone can connect via Bluetooth» → Guardar.

   Sin móvil: botón A = piloto automático · botón B = parar ·
   tocar el logo = bocina · una palmada fuerte = parar el piloto automático.

   Pantalla: símbolo de Bluetooth = esperando al móvil · ✔ = conectado y
   parado · flecha = dirección · A = autopiloto · L = sigue la línea ·
   C = crucero · R = radar.
   ===================================================================== */

// ---------- Ajustes ----------
let distanciaFreno = 15     // cm: frenada de emergencia
let distanciaObstaculo = 25 // cm: el piloto automático esquiva desde aquí
let distanciaCrucero = 20   // cm: distancia que mantiene el crucero

// ---------- Estado ----------
let modo = "manual"         // manual · explorar · carril · crucero · radar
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
let ultimaBocina = 0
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

// ---------- Motores ----------
// La app manda la velocidad de 0 a 100 y los motores van de 0 a 255.
// Por debajo de 45 no tienen fuerza para mover el coche: 1-100 va de 45 a 255.
function pwm(p: number): number {
    if (p <= 0) {
        return 0
    }
    return Math.round(Math.map(Math.min(p, 100), 1, 100, 45, 255))
}

function motor(m: maqueen.Motors, p: number) {
    if (p == 0) {
        maqueen.motorStop(m)
    } else if (p > 0) {
        maqueen.motorRun(m, maqueen.Dir.CW, pwm(p))
    } else {
        maqueen.motorRun(m, maqueen.Dir.CCW, pwm(0 - p))
    }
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
        motor(maqueen.Motors.M1, izq)
    }
    if (der != motorD || der == 0) {
        motor(maqueen.Motors.M2, der)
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

// Los mensajes a la app se guardan aquí y los manda un solo bucle,
// así nunca se mezclan dos mensajes a medias.
function avisar(texto: string) {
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
    let d = maqueen.Ultrasonic()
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
    let salto = Math.abs(x - accX) + Math.abs(y - accY) + Math.abs(z - accZ)
    accX = x
    accY = y
    accZ = z
    if (salto > 1000 && (motorI != 0 || motorD != 0) && modo != "radar" && input.runningTime() - cambioMotor > 400) {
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
    }
    // La app enseña esto en "Recibido": así sabes que el coche te oye.
    if (saludar) {
        saludar = false
        avisar("listo")
    }
})

// ---------- Sin móvil: botones, logo y palmadas ----------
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
input.onSound(DetectedSound.Loud, function () {
    // la propia bocina no cuenta como palmada
    if (input.runningTime() - ultimaBocina > 1500 && (modo != "manual" || movimiento != "parar")) {
        cambiarModo("manual")
        mover("parar")
        avisar("Epalmada")
    }
})

// ---------- Bucle de control: lee los sensores y conduce (~20 veces/s) ----------
basic.forever(function () {
    medirDistancia()
    lineaI = maqueen.readPatrol(maqueen.Patrol.PatrolLeft)
    lineaD = maqueen.readPatrol(maqueen.Patrol.PatrolRight)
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
            bluetooth.uartWriteString("S" + input.acceleration(Dimension.X) + "," + input.acceleration(Dimension.Y) + "," + input.acceleration(Dimension.Z) + "," + input.lightLevel() + "," + input.soundLevel() + "," + input.temperature() + "," + estado + "\n")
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
        ultimaBocina = input.runningTime()
        music.playTone(988, music.beat(BeatFraction.Eighth))
        music.playTone(784, music.beat(BeatFraction.Quarter))
        ultimaBocina = input.runningTime()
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
        maqueen.writeLED(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOn)
    } else {
        maqueen.writeLED(maqueen.LED.LEDLeft, maqueen.LEDswitch.turnOff)
    }
    if (derecho) {
        maqueen.writeLED(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOn)
    } else {
        maqueen.writeLED(maqueen.LED.LEDRight, maqueen.LEDswitch.turnOff)
    }
    basic.pause(300)
})

// ---------- Pantalla: dibuja el estado solo cuando cambia ----------
basic.forever(function () {
    let estado = modo
    if (modo == "manual") {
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
input.setSoundThreshold(SoundThreshold.Loud, 200)
maqueen.motorStop(maqueen.Motors.All)
