import * as THREE from 'three/webgpu';
import { PARAMS } from './config.js';

/**
 * Controlador de vuelo estilizado, ágil y cinematográfico:
 * - Giros coordinados con mayor alabeo (±58°) y respuesta consistente en ratón/teclado.
 * - Toneles 360° (barrel rolls) con Q / E o doble pulsación A / D (curva cúbica 0.62s + evasión lateral + impulso).
 * - Sprint reactivo con Shift / Espacio / clic izquierdo sostenido (sprintEnergy 0 -> 1 con golpe de cámara).
 * - Cámara dinámica con FOV punch (48° -> 66°), inclinación dutch-angle, micro-vibración aerodinámica y reencuadre en giros.
 */
export class FlightController {
  constructor(domElement, camera) {
    this.dom = domElement;
    this.camera = camera;

    this.position = new THREE.Vector3(0, 14, 0);
    this.yaw = 0;
    this.pitch = 0.04;
    this.roll = 0;
    this.turnRate = 0;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.speed = 16.5;
    this.velocity = new THREE.Vector3(0, 0, -16.5);
    this.quaternion = new THREE.Quaternion();
    this.euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.forward = new THREE.Vector3(0, 0, -1);

    this.isBoosting = false;
    this.isGliding = false;
    this.sprintEnergy = 0;
    this.sprintPunch = 0;
    this.wasBoosting = false;

    // Estado de tonel 360°
    this.rollActive = false;
    this.rollDir = 0; // +1 izquierda, -1 derecha
    this.rollProgress = 0;
    this.rollDuration = 0.62;
    this.rollVisualOffset = 0;
    this.lastTapA = 0;
    this.lastTapD = 0;

    // Entradas
    this.keys = new Set();
    this.pointerNDC = new THREE.Vector2(0, 0);
    this.pointerActive = false;
    this.isLeftHolding = false;
    this.lastInputTime = -10;
    this.isRightDragging = false;
    this.isOrbitDragging = false;
    this.lastDragX = 0;
    this.lastDragY = 0;

    // Órbita interactiva
    this.orbitYaw = 0.65;
    this.orbitPitch = 0.24;
    this.orbitDistance = 4.6;
    this.tempOrbitYaw = 0;
    this.tempOrbitPitch = 0;

    // Resorte de cámara cinematográfica
    this.camPos = new THREE.Vector3(0.95, 16.6, 6.4);
    this.camLook = new THREE.Vector3(0, 14.3, -1.2);
    this.smoothedYaw = 0;
    this.smoothedPitch = 0;
    this.smoothedCamRoll = 0;
    this.currentFov = 49;

    this._desiredCamPos = new THREE.Vector3();
    this._desiredLook = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._tmpUp = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._tmpOffset = new THREE.Vector3();
    this._rollDelta = 0;

    this._bindEvents();
  }

  triggerRoll(direction) {
    if (this.rollActive) return;
    this.rollActive = true;
    this.rollDir = direction >= 0 ? 1 : -1;
    this.rollProgress = 0;
    this.sprintPunch = Math.max(this.sprintPunch, 0.55);
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON')) return;
      const now = performance.now();
      if (!e.repeat) {
        if (e.code === 'KeyQ') this.triggerRoll(1);
        else if (e.code === 'KeyE') this.triggerRoll(-1);
        else if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
          if (now - this.lastTapA < 280) this.triggerRoll(1);
          this.lastTapA = now;
        } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
          if (now - this.lastTapD < 280) this.triggerRoll(-1);
          this.lastTapD = now;
        }
      }
      this.keys.add(e.code);
      this.lastInputTime = now * 0.001;
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.isRightDragging = false;
      this.isOrbitDragging = false;
      this.isLeftHolding = false;
    });

    this.dom.addEventListener('contextmenu', (e) => e.preventDefault());

    this.dom.addEventListener('pointermove', (e) => {
      const rect = this.dom.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);

      if (this.isOrbitDragging) {
        const dx = e.clientX - this.lastDragX;
        const dy = e.clientY - this.lastDragY;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
        this.orbitYaw -= dx * 0.0075;
        this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.0065, -0.45, 1.05);
        return;
      }

      if (this.isRightDragging) {
        const dx = e.clientX - this.lastDragX;
        const dy = e.clientY - this.lastDragY;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
        this.tempOrbitYaw -= dx * 0.0075;
        this.tempOrbitPitch = THREE.MathUtils.clamp(this.tempOrbitPitch + dy * 0.0065, -0.35, 0.95);
        return;
      }

      if (PARAMS.cameraMode !== 'orbit') {
        this.pointerActive = true;
        this.lastInputTime = performance.now() * 0.001;
      }
    });

    this.dom.addEventListener('pointerdown', (e) => {
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.lastInputTime = performance.now() * 0.001;
      if (PARAMS.cameraMode === 'orbit') {
        this.isOrbitDragging = true;
      } else if (e.button === 2) {
        this.isRightDragging = true;
      } else if (e.button === 0 && PARAMS.cameraMode === 'chase') {
        this.isLeftHolding = true;
      }
    });

    window.addEventListener('pointerup', () => {
      this.isRightDragging = false;
      this.isOrbitDragging = false;
      this.isLeftHolding = false;
    });

    this.dom.addEventListener('wheel', (e) => {
      if (PARAMS.cameraMode === 'orbit') {
        this.orbitDistance = THREE.MathUtils.clamp(this.orbitDistance + e.deltaY * 0.004, 2.3, 12.5);
      }
    }, { passive: true });

    this.dom.addEventListener('pointerleave', () => {
      this.pointerActive = false;
    });
  }

  setOrbitPose(yaw, pitch, distance) {
    this.orbitYaw = yaw;
    this.orbitPitch = pitch;
    this.orbitDistance = distance;
  }

  update(dt, elapsed, inThermal = false, islandsSystem = null) {
    const sens = PARAMS.controlSensitivity;
    const nowSec = performance.now() * 0.001;
    const idleFor = nowSec - this.lastInputTime;

    let inputYaw = 0;
    let inputPitch = 0;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inputYaw += 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inputYaw -= 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputPitch += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputPitch -= 1;

    this.isBoosting =
      this.keys.has('Space') ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.isLeftHolding ||
      inThermal;
    this.isGliding = this.keys.has('KeyC');

    if (this.isBoosting && !this.wasBoosting) {
      this.sprintPunch = 1.0; // Golpe de cámara inicial al iniciar sprint
    }
    this.wasBoosting = this.isBoosting;
    this.sprintPunch = Math.max(0, this.sprintPunch - dt * 2.4);

    const hasManualKey = inputYaw !== 0 || inputPitch !== 0;

    if (!hasManualKey && this.pointerActive && idleFor < 4.5 && !this.isRightDragging && PARAMS.cameraMode === 'chase') {
      const dead = 0.08;
      const px = Math.abs(this.pointerNDC.x) > dead ? (this.pointerNDC.x - Math.sign(this.pointerNDC.x) * dead) / (1 - dead) : 0;
      const py = Math.abs(this.pointerNDC.y) > dead ? (this.pointerNDC.y - Math.sign(this.pointerNDC.y) * dead) / (1 - dead) : 0;
      const ptrFade = idleFor > 1.5 && !this.isLeftHolding ? Math.max(0, 1 - (idleFor - 1.5) / 1.8) : 1.0;
      inputYaw = -px * 1.05 * ptrFade;
      inputPitch = py * 0.78 * ptrFade;
    }

    if ((!hasManualKey && idleFor >= 4.5 && !this.isBoosting && !this.rollActive) || PARAMS.cameraMode === 'orbit') {
      inputYaw = Math.sin(elapsed * 0.23) * 0.34;
      inputPitch = Math.sin(elapsed * 0.31) * 0.14 + (16.0 - this.position.y) * 0.015;
    }

    // Suavizado consistente y ágil
    const targetTurnRate = inputYaw * 1.42 * sens;
    const targetPitchRate = inputPitch * 0.96 * sens;
    this.turnRate = THREE.MathUtils.lerp(this.turnRate, targetTurnRate, Math.min(1, dt * 5.8));
    this.pitchRate = THREE.MathUtils.lerp(this.pitchRate, targetPitchRate, Math.min(1, dt * 5.8));

    // Energía de sprint suave (ataque rápido, caída elegante)
    const targetSprint = this.isBoosting ? 1.0 : 0.0;
    const sprintLerpRate = this.isBoosting ? 5.6 : 2.8;
    this.sprintEnergy = THREE.MathUtils.lerp(this.sprintEnergy, targetSprint, Math.min(1, dt * sprintLerpRate));

    // --- TONEL 360° (BARREL ROLL) ---
    let rollRateNow = 0;
    let rollStrafe = 0;
    if (this.rollActive) {
      const prevOffset = this.rollVisualOffset;
      this.rollProgress += dt / this.rollDuration;
      if (this.rollProgress >= 1.0) {
        this.rollActive = false;
        this.rollProgress = 0;
        this.rollVisualOffset = 0;
      } else {
        // Curva cúbica ease-in-out suave e impactante
        const t = this.rollProgress;
        const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        this.rollVisualOffset = this.rollDir * eased * Math.PI * 2;
        rollStrafe = -this.rollDir * Math.sin(t * Math.PI) * 14.0;
      }
      rollRateNow = (this.rollVisualOffset - prevOffset) / Math.max(0.008, dt);
    } else {
      this.rollVisualOffset = 0;
    }

    const yawRollBonus = this.rollActive ? this.rollDir * 0.45 : 0;
    this.yaw += (this.turnRate + yawRollBonus) * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + this.pitchRate * dt, -0.82, 0.80);

    if (Math.abs(inputPitch) < 0.05 && idleFor > 0.65) {
      this.pitch = THREE.MathUtils.lerp(this.pitch, 0.02, Math.min(1, dt * 0.9));
    }

    // Alabeo coordinado profundo (±58° = ~1.01 rad)
    const targetBank = THREE.MathUtils.clamp(this.turnRate * 0.72, -1.01, 1.01);
    const prevRoll = this.roll;
    this.roll = THREE.MathUtils.lerp(this.roll, targetBank, Math.min(1, dt * 6.2));
    this.rollRate = rollRateNow + (this.roll - prevRoll) / Math.max(0.008, dt);

    // Velocidad reactiva (sprint contundente hasta ~36+ m/s)
    const baseCruise = 16.5 * PARAMS.flightSpeed;
    const diveBonus = Math.max(0, -this.pitch) * 16.0;
    const climbPenalty = Math.max(0, this.pitch) * 3.0;
    const boostAdd = this.sprintEnergy * 18.5 * PARAMS.flightSpeed + (this.rollActive ? 6.0 : 0);
    const glideAdd = this.isGliding ? -1.8 + diveBonus * 0.60 : 0;
    const targetSpeed = THREE.MathUtils.clamp(baseCruise + diveBonus - climbPenalty + boostAdd + glideAdd, 9.5, 48.0);
    this.speed = THREE.MathUtils.lerp(this.speed, targetSpeed, Math.min(1, dt * (this.isBoosting ? 4.8 : 3.0)));

    this.euler.set(this.pitch, this.yaw, this.roll + this.rollVisualOffset, 'YXZ');
    this.quaternion.setFromEuler(this.euler);
    this.forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();

    this._tmpRight.set(1, 0, 0).applyAxisAngle(this._worldUp, this.yaw);
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
    this.velocity.addScaledVector(this._tmpRight, rollStrafe);

    // Evasión suave alrededor de islas flotantes
    if (islandsSystem) {
      islandsSystem.applyAvoidance(this.position, this.velocity);
    }

    const hoverBob = Math.sin(elapsed * 2.1) * 0.14;
    this.position.addScaledVector(this.velocity, dt);
    this.position.y += hoverBob * dt;

    if (this.position.y < -22) {
      this.position.y = -22;
      this.pitch = THREE.MathUtils.lerp(this.pitch, 0.28, Math.min(1, dt * 4));
    } else if (this.position.y > 145) {
      this.position.y = 145;
      this.pitch = THREE.MathUtils.lerp(this.pitch, -0.22, Math.min(1, dt * 3));
    }

    this._updateCamera(dt, elapsed);

    return {
      position: this.position,
      quaternion: this.quaternion,
      forward: this.forward,
      velocity: this.velocity,
      speed: this.speed,
      turnRate: this.turnRate,
      pitchRate: this.pitchRate,
      rollRate: this.rollRate,
      isRolling: this.rollActive,
      isBoosting: this.isBoosting,
      isGliding: this.isGliding,
      sprintEnergy: this.sprintEnergy,
      sprintPunch: this.sprintPunch
    };
  }

  _updateCamera(dt, elapsed) {
    const mode = PARAMS.cameraMode;
    const fx = PARAMS.cameraEffects ?? 1.0;

    const aspect = this.camera.aspect || 1;
    const portraitScale = aspect < 1 ? Math.min(1.56, Math.pow(1 / Math.max(0.45, aspect), 0.72)) : 1.0;

    let targetFov;
    if (mode === 'orbit') {
      targetFov = Math.min(72, 42 * portraitScale);
    } else {
      const baseFov = 48.5;
      const sprintFov = (this.sprintEnergy * 15.5 + this.sprintPunch * 5.0) * fx;
      const rollFov = this.rollActive ? Math.sin(this.rollProgress * Math.PI) * 3.8 * fx : 0;
      const speedFov = THREE.MathUtils.clamp((this.speed - 15) / 26, 0, 1) * 3.5 * fx;
      targetFov = Math.min(84, (baseFov + sprintFov + rollFov + speedFov) * portraitScale);
    }
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 6.5));
    if (Math.abs(this.camera.fov - this.currentFov) > 0.04) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    if (mode === 'orbit') {
      const worldYaw = this.yaw + this.orbitYaw;
      const cosP = Math.cos(this.orbitPitch);
      this._desiredCamPos.set(
        this.position.x + Math.sin(worldYaw) * cosP * this.orbitDistance,
        this.position.y + 0.90 + Math.sin(this.orbitPitch) * this.orbitDistance,
        this.position.z + Math.cos(worldYaw) * cosP * this.orbitDistance
      );
      this._desiredLook.set(this.position.x, this.position.y + 0.90, this.position.z);
      this.camPos.lerp(this._desiredCamPos, Math.min(1, dt * 10));
      this.camLook.lerp(this._desiredLook, Math.min(1, dt * 12));
      this.camera.position.copy(this.camPos);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.camLook);
    } else if (mode === 'side') {
      const sideYaw = this.yaw + Math.PI * 0.44;
      const dist = 6.2 + this.sprintEnergy * 0.8;
      this._desiredCamPos.set(
        this.position.x + Math.sin(sideYaw) * dist,
        this.position.y + 1.15 + Math.sin(elapsed * 0.8) * 0.14,
        this.position.z + Math.cos(sideYaw) * dist
      );
      this._desiredLook.copy(this.position).addScaledVector(this.forward, -0.95);
      this._desiredLook.y += 0.52;
      this.camPos.lerp(this._desiredCamPos, Math.min(1, dt * 7.5));
      this.camLook.lerp(this._desiredLook, Math.min(1, dt * 9));
      this.camera.position.copy(this.camPos);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.camLook);
    } else {
      if (!this.isRightDragging) {
        this.tempOrbitYaw = THREE.MathUtils.lerp(this.tempOrbitYaw, 0, Math.min(1, dt * 3.8));
        this.tempOrbitPitch = THREE.MathUtils.lerp(this.tempOrbitPitch, 0, Math.min(1, dt * 3.8));
      }

      this.smoothedYaw = THREE.MathUtils.lerp(this.smoothedYaw, this.yaw, Math.min(1, dt * 4.8));
      this.smoothedPitch = THREE.MathUtils.lerp(this.smoothedPitch, this.pitch * 0.65, Math.min(1, dt * 4.4));

      const camYaw = this.smoothedYaw + this.tempOrbitYaw;
      const camPitch = this.smoothedPitch + this.tempOrbitPitch;
      this._tmpEuler.set(camPitch * 0.52, camYaw, 0, 'YXZ');
      this._tmpQuat.setFromEuler(this._tmpEuler);

      // Pullback dramático + respiro de zoom en tonel 360° y encuadre simétrico en giros
      const rollDist = this.rollActive ? Math.sin(this.rollProgress * Math.PI) * 0.42 * fx : 0;
      const dist = 6.55 + this.sprintEnergy * 1.15 + this.sprintPunch * 0.45 + rollDist;
      const height = 2.62 - this.sprintEnergy * 0.58;
      const sideLead = 0.34 + this.turnRate * 0.88;
      this._tmpOffset.set(sideLead, height, dist).applyQuaternion(this._tmpQuat);
      this._desiredCamPos.copy(this.position).add(this._tmpOffset);

      this._tmpRight.set(1, 0, 0).applyQuaternion(this._tmpQuat);
      this._desiredLook.copy(this.position)
        .addScaledVector(this.forward, 0.7 + this.sprintEnergy * 0.8)
        .addScaledVector(this._tmpRight, -this.turnRate * 1.15);
      this._desiredLook.y += 0.36;

      this.camPos.lerp(this._desiredCamPos, Math.min(1, dt * 8.5));
      this.camLook.lerp(this._desiredLook, Math.min(1, dt * 11.0));

      // Micro-vibración orgánica aerodinámica en sprint/picado
      const shakeAmp = (this.sprintEnergy * 0.042 + Math.max(0, (this.speed - 28) / 20) * 0.03) * fx;
      const shakeX = (Math.sin(elapsed * 37.0) + Math.cos(elapsed * 53.0) * 0.5) * shakeAmp;
      const shakeY = (Math.cos(elapsed * 41.0) + Math.sin(elapsed * 61.0) * 0.5) * shakeAmp;
      this.camera.position.copy(this.camPos);
      this.camera.position.x += shakeX;
      this.camera.position.y += shakeY;

      // Dutch-angle dinámico sutil en giros + acento simpático en tonel 360° (~9° máx.)
      const rollImpulse = this.rollActive ? Math.sin(this.rollProgress * Math.PI) * this.rollDir * 0.16 : 0;
      const targetCamRoll = (this.roll * 0.22 + rollImpulse) * fx;
      this.smoothedCamRoll = THREE.MathUtils.lerp(this.smoothedCamRoll, targetCamRoll, Math.min(1, dt * 5.0));
      this._tmpUp.set(Math.sin(this.smoothedCamRoll), Math.cos(this.smoothedCamRoll), 0).applyQuaternion(this._tmpQuat);
      this.camera.up.copy(this._tmpUp);
      this.camera.lookAt(this.camLook);
    }
  }
}
