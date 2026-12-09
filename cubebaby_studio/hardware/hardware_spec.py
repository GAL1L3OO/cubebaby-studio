"""Especificação técnica auditada do hardware Cuvave / M-VAVE Cube Baby (versão Guitarra Elétrica).

Todas as especificações, nomes de modelos, ordem da cadeia de sinal e limitações abaixo
foram verificados diretamente no manual oficial da M-VAVE (CUBE-BABY Guitar Effector).
Nenhum controle, comando MIDI ou protocolo USB fictício é presumido.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Dict, List

HARDWARE_INFO: Dict[str, Any] = {
    "model": "Cuvave / M-VAVE Cube Baby (Guitarra Elétrica - Edição Preta)",
    "variants_warning": (
        "Esta especificação corresponde estritamente à versão para guitarra elétrica "
        "(Cube Baby padrão/preto). As versões Cube Baby Bass e Cube Baby AC (violão) "
        "possuem preamps e IRs diferentes."
    ),
    "sample_rate": "48 kHz / 24-bit",
    "battery": "780 mAh interna (~6h de autonomia, recarga USB 5V/2A)",
    "dimensions_mm": "161 x 57 x 17,5 mm",
    "weight_g": 260,
    "preset_slots": ["A", "B", "C"],
    "operation_modes": {
        "PRESET": "Modo padrão ao ligar. Footswitches A/B/C alternam os 3 presets salvos. Apenas VOLUME atua em tempo real.",
        "LIVE": "Toque curto em B+C. Modo WYSIWYG: knobs refletem o som em tempo real e C/B/A ligam ou desligam os 3 grupos de módulos.",
        "EDIT": "Toque curto em A+B. Permite ajustar fino nos presets salvos e sobrescrever segurando A, B ou C por ~2s.",
        "TUNER": "Pressionar B+C por ~2s ativa o afinador usando os LEDs de 6 knobs.",
        "BLUETOOTH": "Pressionar A+B por ~2s liga/desliga o Bluetooth (apenas reprodução de áudio de acompanhamento; sem controle MIDI).",
    },
    "footswitch_groups_live": {
        "C": {"label": "PREAMP", "controls": ["TYPE", "GAIN", "TONE"]},
        "B": {"label": "MOD + DELAY", "controls": ["MOD", "TIME", "FB", "MIX"]},
        "A": {"label": "REVERB + IR CAB", "controls": ["REVERB", "IR_CAB"]},
    },
    "usb_integration_status": {
        "official_software": "M-VAVE CubeSuite (Windows/macOS/Android/iOS)",
        "direct_usb_control_in_app": True,
        "reason": (
            "Comunicação USB-MIDI SysEx decodificada e validada na unidade real (VID_301A&PID_5555): "
            "leitura/gravação direta dos 3 presets (Flash 48B) e controle em tempo real (RAM 21B) integrados "
            "nativamente sem precisar abrir o CubeSuite. Apenas upload de áudio .WAV de IR na Flash ainda usa o CubeSuite."
        ),
    },
}

# Cadeia de sinal fixa documentada no manual oficial (ordem não alterável no hardware)
SIGNAL_CHAIN_ORDER: List[str] = [
    "TUNER",
    "PREAMP",
    "MOD",
    "DELAY",
    "REVERB",
    "IR_CAB",
    "VOLUME",
]

# 9 posições reais do knob TYPE (Preamp)
PREAMP_MODELS: Dict[int, Dict[str, Any]] = {
    1: {
        "slot": 1,
        "name": "Power-Zone Clean",
        "category": "clean",
        "character": "Clean de alto headroom, transparente e equilibrado, ótimo para bases limpas e post-punk com chorus.",
    },
    2: {
        "slot": 2,
        "name": "US Gold 100 Clean",
        "category": "clean",
        "character": "Clean americano quente com leve brilho nas altas frequências; aceita bem dinâmica de palhetada.",
    },
    3: {
        "slot": 3,
        "name": "Two Stone Coral OD",
        "category": "overdrive",
        "character": "Overdrive boutique dinâmico, médios suaves e calorosos, ideal para blues-rock e solos expressivos.",
    },
    4: {
        "slot": 4,
        "name": "Doctor3 B",
        "category": "overdrive",
        "character": "Crunch articulado com ataque definido e médios presentes; excelente para classic rock (Eagles, Pink Floyd crunch).",
    },
    5: {
        "slot": 5,
        "name": "Cali JP A",
        "category": "overdrive",
        "character": "Overdrive encorpado com sustentação cremosa e foco em médio-graves; ótimo para solos cantados.",
    },
    6: {
        "slot": 6,
        "name": "Day Tripper OD",
        "category": "distortion",
        "character": "Distorção clássica de rock com grão orgânico e boa definição de acordes e bends.",
    },
    7: {
        "slot": 7,
        "name": "Shittcow Dist",
        "category": "distortion",
        "character": "Distorção agressiva de alto ganho com ataque incisivo para riffs pesados e solos cortantes.",
    },
    8: {
        "slot": 8,
        "name": "Wo Stone Coral OD",
        "category": "distortion",
        "character": "Distorção quente, densa e com sustain prolongado; destaque para solos de hard rock (Slash, Scorpions, Gilmour lead).",
    },
    9: {
        "slot": 9,
        "name": "Mr Smith Dist",
        "category": "distortion",
        "character": "High gain moderno com forte saturação e compressão natural para metal e leads de altíssimo ganho.",
    },
}

# 9 posições reais do knob IR CAB (Slot 1 = Desligado; Slots 2-9 = 8 IRs de fábrica)
IR_CAB_MODELS: Dict[int, Dict[str, Any]] = {
    1: {
        "slot": 1,
        "name": "IR OFF (Desligado / DI)",
        "cab_type": "None",
        "character": "Desativa a simulação de gabinete. Use ao ligar no retorno/input de um amplificador real com falante.",
    },
    2: {
        "slot": 2,
        "name": "Line 6 Vetta",
        "cab_type": "1x12",
        "character": "Gabinete 1x12 focado e direto, ótimo para cleans definidos e post-punk.",
    },
    3: {
        "slot": 3,
        "name": "Marshall 1960AV",
        "cab_type": "4x12",
        "character": "Clássico 4x12 com médios encorpados (estilo Vintage 30); referência para hard rock e solos de Les Paul.",
    },
    4: {
        "slot": 4,
        "name": "Marshall 1960A T75 La610",
        "cab_type": "4x12",
        "character": "4x12 com agudos abertos e graves firmes; ótimo para cleans com modulação e rock clássico.",
    },
    5: {
        "slot": 5,
        "name": "VHT Deliverance",
        "cab_type": "2x12",
        "character": "2x12 seco, firme e focado nos médios, excelente para definição em solos distorcidos.",
    },
    6: {
        "slot": 6,
        "name": "Soldano",
        "cab_type": "2x12",
        "character": "2x12 equilibrado com médios suaves e ótima projeção para overdrive e solos melódicos.",
    },
    7: {
        "slot": 7,
        "name": "Peavey 5150 + Mesa Oversized",
        "cab_type": "4x12",
        "character": "4x12 grande com graves profundos e peso moderno para metal e solos densos.",
    },
    8: {
        "slot": 8,
        "name": "JSX KT77 + Mesa Stiletto AKG C1000",
        "cab_type": "4x12",
        "character": "4x12 articulado com resposta de médios-altos clara para leads técnicos.",
    },
    9: {
        "slot": 9,
        "name": "Diezel V30 SM57 (Soldano HR Power Amp)",
        "cab_type": "4x12",
        "character": "4x12 microfonado com SM57, ataque firme e presença de palco para distorções encorpadas.",
    },
}

# Recursos ausentes no hardware real e estratégias honestas de compensação
UNSUPPORTED_HARDWARE_FEATURES: Dict[str, Dict[str, str]] = {
    "compressor": {
        "label": "Compressor dedicado",
        "status": "Não existe no hardware Cube Baby",
        "compensation": (
            "Compense usando preamps com compressão natural em ganhos moderados (ex.: Two Stone Coral OD, "
            "Cali JP A ou Wo Stone Coral OD), ataque mais consistente na palhetada ou um pedal compressor externo antes do IN."
        ),
    },
    "noise_gate": {
        "label": "Noise Gate",
        "status": "Não existe no hardware Cube Baby",
        "compensation": (
            "Evite GAIN acima de 80% com single-coils; abaixe o volume da guitarra nas pausas, use "
            "posições hum-cancelling (2 ou 4 em Strat) ou posicione um noise gate externo antes do Cube Baby."
        ),
    },
    "eq_3_band": {
        "label": "Equalizador de 3 bandas (Bass / Mid / Treble)",
        "status": "Não existe no hardware Cube Baby (apenas 1 knob TONE)",
        "compensation": (
            "Use o knob TONE para brilho geral e escolha o IR CAB como moldador de curva de médios/graves "
            "(ex.: Marshall 1960AV para mais médios, 5150+Mesa para mais graves), combinando com o knob Tone da própria guitarra."
        ),
    },
    "flanger": {
        "label": "Flanger / Tremolo / Wah / Pitch",
        "status": "Não existe no hardware Cube Baby (MOD possui apenas Chorus OU Phaser)",
        "compensation": (
            "Para texturas próximas a flanger suave, use Phaser leve no knob MOD (entre 1h e 2h30) "
            "ou Chorus moderado (entre 9h30 e 10h30). Chorus e Phaser são mutuamente exclusivos."
        ),
    },
    "dedicated_overdrive_pedal": {
        "label": "Overdrive/Booster separado antes do amplificador",
        "status": "Não existe no hardware Cube Baby (ganho vem exclusivamente do Preamp)",
        "compensation": (
            "Selecione um preamp de categoria superior (ex.: Wo Stone Coral OD ou Cali JP A) para "
            "reproduzir o efeito de amp empurrado por overdrive, ou use um pedal de OD físico antes do IN."
        ),
    },
    "reverb_decay_tone": {
        "label": "Controles separados de Decay/Tone/Tipo de Reverb",
        "status": "Não existe no hardware Cube Baby (apenas 1 knob REVERB mix)",
        "compensation": (
            "Para simular ambientes maiores ou caudas longas sem embolar, combine REVERB moderado com "
            "DELAY de TIME médio-longo, FB baixo-médio e MIX discreto."
        ),
    },
    "tap_tempo": {
        "label": "Tap Tempo no Delay",
        "status": "Não existe no hardware Cube Baby",
        "compensation": (
            "Ajuste o knob TIME manualmente ouvindo o pulso da música (ou usando o metrônomo/backing track via Bluetooth)."
        ),
    },
    "chain_reordering": {
        "label": "Reordenação da cadeia de sinal",
        "status": "Não existe no hardware Cube Baby (cadeia fixa)",
        "compensation": (
            "A ordem física é sempre Preamp → MOD → Delay → Reverb → IR Cab → Volume. "
            "Note que o IR Cab vem após Delay e Reverb, colorindo levemente as caudas de ambiência."
        ),
    },
}


def clamp_int(value: Any, min_val: int, max_val: int, default: int) -> int:
    """Converte e limita um valor inteiro ao intervalo permitido pelo hardware."""
    try:
        parsed = int(round(float(value)))
    except (TypeError, ValueError):
        return default
    return max(min_val, min(max_val, parsed))


def percent_to_clock(value: int) -> str:
    """Converte 0..100% em posição de relógio de potenciômetro físico (7h a 5h)."""
    v = clamp_int(value, 0, 100, 50)
    # 0% = 7:00 (210°), 50% = 12:00 (360°), 100% = 5:00 (510°) -> arco de 300° = 10 horas de relógio
    total_minutes = round((v / 100.0) * 600)  # 0 a 600 minutos a partir das 7h00
    hours = 7 + (total_minutes // 60)
    minutes = total_minutes % 60
    # Arredonda para múltiplos de 15 minutos para leitura prática no pedal físico
    quarter = round(minutes / 15) * 15
    if quarter == 60:
        hours += 1
        quarter = 0
    if hours > 12:
        hours -= 12
    if quarter == 0:
        return f"{hours}h"
    return f"{hours}h{quarter:02d}"


def mod_state_description(mod_value: int) -> Dict[str, Any]:
    """Interpreta o knob bipolar MOD conforme manual/CubeSuite (0-6 Chorus, 7-8 Off, 9-15 Phaser)."""
    v = clamp_int(mod_value, 0, 100, 50)
    cubesuite_val = round((v / 100.0) * 15)
    if v <= 43:
        # Quanto mais à esquerda (menor v), mais intenso o Chorus
        intensity = round(((43 - v) / 43.0) * 100)
        return {
            "effect": "chorus",
            "active": True,
            "intensity_pct": max(5, intensity),
            "cubesuite_value": min(6, cubesuite_val),
            "clock": percent_to_clock(v),
            "label": f"Chorus ({max(5, intensity)}%)",
        }
    if v >= 57:
        # Quanto mais à direita (maior v), mais intenso o Phaser
        intensity = round(((v - 57) / 43.0) * 100)
        return {
            "effect": "phaser",
            "active": True,
            "intensity_pct": max(5, intensity),
            "cubesuite_value": max(9, cubesuite_val),
            "clock": percent_to_clock(v),
            "label": f"Phaser ({max(5, intensity)}%)",
        }
    return {
        "effect": "off",
        "active": False,
        "intensity_pct": 0,
        "cubesuite_value": 7 if v < 50 else 8,
        "clock": "12h",
        "label": "Desligado (Centro)",
    }


@dataclass
class CubeBabyPatch:
    """Representação exata e validada de uma configuração física do Cuvave Cube Baby."""

    type_slot: int = 1
    gain: int = 25
    tone: int = 50
    mod: int = 50  # 0..43 Chorus | 44..56 OFF | 57..100 Phaser
    delay_time: int = 45
    delay_fb: int = 30
    delay_mix: int = 0  # 0 = Delay OFF
    reverb: int = 25  # 0 = Reverb OFF
    ir_cab_slot: int = 3  # 1 = IR OFF | 2..9 = IRs de fábrica
    volume: int = 70
    footswitch_c_preamp: bool = True
    footswitch_b_mod_delay: bool = True
    footswitch_a_reverb_ir: bool = True

    def validate(self) -> "CubeBabyPatch":
        """Garante que todos os controles respeitem estritamente os limites físicos do Cube Baby."""
        self.type_slot = clamp_int(self.type_slot, 1, 9, 1)
        self.gain = clamp_int(self.gain, 0, 100, 30)
        self.tone = clamp_int(self.tone, 0, 100, 50)
        self.mod = clamp_int(self.mod, 0, 100, 50)
        self.delay_time = clamp_int(self.delay_time, 0, 100, 40)
        self.delay_fb = clamp_int(self.delay_fb, 0, 100, 30)
        self.delay_mix = clamp_int(self.delay_mix, 0, 100, 0)
        self.reverb = clamp_int(self.reverb, 0, 100, 20)
        self.ir_cab_slot = clamp_int(self.ir_cab_slot, 1, 9, 3)
        self.volume = clamp_int(self.volume, 0, 100, 70)
        self.footswitch_c_preamp = bool(self.footswitch_c_preamp)
        self.footswitch_b_mod_delay = bool(self.footswitch_b_mod_delay)
        self.footswitch_a_reverb_ir = bool(self.footswitch_a_reverb_ir)
        return self

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "CubeBabyPatch":
        if not isinstance(data, dict):
            return cls().validate()
        patch = cls(
            type_slot=data.get("type_slot", 1),
            gain=data.get("gain", 25),
            tone=data.get("tone", 50),
            mod=data.get("mod", 50),
            delay_time=data.get("delay_time", 45),
            delay_fb=data.get("delay_fb", 30),
            delay_mix=data.get("delay_mix", 0),
            reverb=data.get("reverb", 25),
            ir_cab_slot=data.get("ir_cab_slot", 3),
            volume=data.get("volume", 70),
            footswitch_c_preamp=data.get("footswitch_c_preamp", True),
            footswitch_b_mod_delay=data.get("footswitch_b_mod_delay", True),
            footswitch_a_reverb_ir=data.get("footswitch_a_reverb_ir", True),
        )
        return patch.validate()

    def to_dict(self) -> Dict[str, Any]:
        self.validate()
        raw = asdict(self)
        preamp = PREAMP_MODELS[self.type_slot]
        ir_cab = IR_CAB_MODELS[self.ir_cab_slot]
        mod_info = mod_state_description(self.mod)
        raw["resolved"] = {
            "preamp_name": preamp["name"],
            "preamp_category": preamp["category"],
            "ir_cab_name": ir_cab["name"],
            "ir_cab_type": ir_cab["cab_type"],
            "mod_info": mod_info,
            "clocks": {
                "gain": percent_to_clock(self.gain),
                "tone": percent_to_clock(self.tone),
                "mod": mod_info["clock"],
                "delay_time": percent_to_clock(self.delay_time),
                "delay_fb": percent_to_clock(self.delay_fb),
                "delay_mix": percent_to_clock(self.delay_mix),
                "reverb": percent_to_clock(self.reverb),
                "volume": percent_to_clock(self.volume),
            },
            "active_modules": {
                "preamp": self.footswitch_c_preamp,
                "mod": self.footswitch_b_mod_delay and mod_info["active"],
                "delay": self.footswitch_b_mod_delay and self.delay_mix > 0,
                "reverb": self.footswitch_a_reverb_ir and self.reverb > 0,
                "ir_cab": self.footswitch_a_reverb_ir and self.ir_cab_slot > 1,
            },
        }
        return raw

    def generate_physical_instructions(self, target_slot: str = "A") -> List[str]:
        """Gera passo a passo exato para reproduzir o timbre no Cube Baby físico."""
        self.validate()
        slot = target_slot.upper() if target_slot.upper() in ("A", "B", "C") else "A"
        preamp = PREAMP_MODELS[self.type_slot]
        ir_cab = IR_CAB_MODELS[self.ir_cab_slot]
        mod_info = mod_state_description(self.mod)

        steps: List[str] = [
            f"1. Ligue o Cube Baby e dê um toque curto simultâneo em B+C para entrar no modo LIVE. Ajuste VOLUME inicialmente para {self.volume}% ({percent_to_clock(self.volume)}).",
        ]

        if self.footswitch_c_preamp:
            steps.append(
                f"2. Módulo PREAMP (Footswitch C aceso): gire TYPE para o slot {self.type_slot} "
                f"({preamp['name']}), GAIN em {self.gain}% ({percent_to_clock(self.gain)}) e "
                f"TONE em {self.tone}% ({percent_to_clock(self.tone)})."
            )
        else:
            steps.append("2. Módulo PREAMP (Footswitch C apagado): mantenha o bloco de preamp desligado.")

        if self.footswitch_b_mod_delay and (mod_info["active"] or self.delay_mix > 0):
            mod_text = (
                f"MOD em {mod_info['clock']} ({mod_info['label']})"
                if mod_info["active"]
                else "MOD exatamente no centro (12h — LED apagado)"
            )
            delay_text = (
                f"DELAY com TIME em {self.delay_time}% ({percent_to_clock(self.delay_time)}), "
                f"FB em {self.delay_fb}% ({percent_to_clock(self.delay_fb)}) e "
                f"MIX em {self.delay_mix}% ({percent_to_clock(self.delay_mix)})"
                if self.delay_mix > 0
                else "DELAY com MIX totalmente à esquerda (7h — desligado)"
            )
            steps.append(f"3. Módulo MOD + DELAY (Footswitch B aceso): ajuste {mod_text}; {delay_text}.")
        else:
            steps.append("3. Módulo MOD + DELAY (Footswitch B apagado): mantenha modulação e delay desligados.")

        if self.footswitch_a_reverb_ir and (self.reverb > 0 or self.ir_cab_slot > 1):
            rev_text = (
                f"REVERB em {self.reverb}% ({percent_to_clock(self.reverb)})"
                if self.reverb > 0
                else "REVERB totalmente à esquerda (7h — desligado)"
            )
            ir_text = (
                f"IR CAB no slot {self.ir_cab_slot} ({ir_cab['name']} - {ir_cab['cab_type']})"
                if self.ir_cab_slot > 1
                else "IR CAB no slot 1 (Desligado — use apenas se ligado em amplificador real)"
            )
            steps.append(f"4. Módulo REVERB + IR CAB (Footswitch A aceso): ajuste {rev_text}; {ir_text}.")
        else:
            steps.append("4. Módulo REVERB + IR CAB (Footswitch A apagado): mantenha reverb e IR desligados.")

        steps.append(
            f"5. Salvar no pedal: mantenha o footswitch {slot} pressionado por ~2 segundos até o LED piscar rápido e parar. "
            "Dê um toque curto em B+C para voltar ao modo PRESET e testar."
        )
        return steps


def get_hardware_manifest() -> Dict[str, Any]:
    """Retorna o manifesto completo de hardware para a UI, motor de timbres e IA."""
    return {
        "hardware": HARDWARE_INFO,
        "signal_chain": SIGNAL_CHAIN_ORDER,
        "preamps": list(PREAMP_MODELS.values()),
        "ir_cabs": list(IR_CAB_MODELS.values()),
        "unsupported_features": UNSUPPORTED_HARDWARE_FEATURES,
    }
