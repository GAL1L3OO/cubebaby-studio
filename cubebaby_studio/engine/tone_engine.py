"""Motor de Engenharia de Timbres para Cuvave / M-VAVE Cube Baby.

Transforma referências musicais, contexto da guitarra (modelo, captador, posição e afinação)
e intenções sonoras em configurações 100% compatíveis com os controles físicos reais do Cube Baby.
Zero valores aleatórios: todos os parâmetros são determinísticos e auditáveis.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass
from typing import Any, Dict, List, Optional, Tuple

from cubebaby_studio.hardware import (
    CubeBabyPatch,
    IR_CAB_MODELS,
    PREAMP_MODELS,
    SIGNAL_CHAIN_ORDER,
    UNSUPPORTED_HARDWARE_FEATURES,
)


def _normalize_text(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text.lower())
    clean = "".join(ch for ch in nfkd if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", clean).strip()


@dataclass
class GuitarContext:
    """Contexto físico do instrumento do usuário para compensação de timbre."""

    guitar_model: str = "Les Paul / Humbucker"
    pickup_type: str = "humbucker"  # humbucker | single_coil | p90 | active_humbucker
    pickup_position: str = "bridge"  # neck | neck_middle | middle | bridge_middle | bridge
    tuning: str = "E Standard"

    @classmethod
    def from_dict(cls, data: Optional[Dict[str, Any]]) -> "GuitarContext":
        if not isinstance(data, dict):
            return cls()
        return cls(
            guitar_model=str(data.get("guitar_model") or "Les Paul / Humbucker").strip(),
            pickup_type=str(data.get("pickup_type") or "humbucker").strip().lower(),
            pickup_position=str(data.get("pickup_position") or "bridge").strip().lower(),
            tuning=str(data.get("tuning") or "E Standard").strip(),
        )

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


# Base de referência curada — todos os patches validados estritamente contra o hardware real
CURATED_PROFILES: List[Dict[str, Any]] = [
    {
        "id": "november_rain_solo",
        "keywords": ["november rain", "guns n roses", "guns n' roses", "slash"],
        "section_keywords": ["solo", "primeiro solo", "solo 1", "solo 2", "outro", "final"],
        "song_name": "November Rain",
        "artist": "Guns N' Roses (Slash)",
        "section": "Solo 1 / Solo Principal",
        "tone_type": "lead_sustain",
        "target_pickup": "humbucker",
        "target_position": "neck",
        "original_tuning": "Eb Standard (1/2 tom abaixo)",
        "original_rig": "Gibson Les Paul (captador do braço com Tone fechado em ~6-7) + Marshall Silver Jubilee / JCM800 + 4x12 Vintage 30 + Reverb Hall/Delay sutil.",
        "analysis_summary": (
            "Timbre icônico de 'woman tone' moderno: médio-graves cremosos, agudos arredondados, "
            "alto sustain sem aspereza e ambiência cinematográfica que sustenta bends longos."
        ),
        "recommended_guitar_setup": (
            "Use preferencialmente captador Humbucker na posição do BRAÇO (Neck), Volume da guitarra em 10 "
            "e Tone da guitarra reduzido para 6–7 para arredondar os agudos. Afinação original: Eb Standard (1/2 tom abaixo)."
        ),
        "dynamics_notes": (
            "Ataque firme mas controlado nos bends de 1 tom e 1,5 tom; deixe o sustain do preamp sustentar "
            "as notas longas e use vibrato largo."
        ),
        "missing_features_keys": ["compressor", "eq_3_band", "reverb_decay_tone"],
        "clarification_question": (
            "Você quer focar no Solo 1/2 (mais cremoso no captador do braço) ou prefere o Solo Final/Outro "
            "(mais agressivo, com captador da ponte e TONE mais aberto)?"
        ),
        "patch": {
            "type_slot": 8,  # Wo Stone Coral OD (Distortion quente com sustain)
            "gain": 72,
            "tone": 42,
            "mod": 50,  # OFF
            "delay_time": 54,
            "delay_fb": 32,
            "delay_mix": 24,
            "reverb": 42,
            "ir_cab_slot": 3,  # Marshall 1960AV 4x12
            "volume": 72,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "november_rain_outro",
        "keywords": ["november rain outro", "november rain final", "solo final november rain"],
        "section_keywords": ["outro", "final"],
        "song_name": "November Rain",
        "artist": "Guns N' Roses (Slash)",
        "section": "Solo Final (Outro)",
        "tone_type": "lead_sustain",
        "target_pickup": "humbucker",
        "target_position": "bridge",
        "original_tuning": "Eb Standard (1/2 tom abaixo)",
        "original_rig": "Gibson Les Paul (ponte/braço alternados) + Marshall JCM800 empurrado + 4x12 Vintage 30.",
        "analysis_summary": (
            "Mais mordida e ataque que o primeiro solo, mantendo sustain denso e presença nos médios-altos "
            "para cortar a orquestração e a bateria pesada do final."
        ),
        "recommended_guitar_setup": (
            "Captador da PONTE (Bridge) com Volume em 10 e Tone em 8–9 para maior ataque nas frases rápidas. "
            "Afinação original: Eb Standard."
        ),
        "dynamics_notes": "Palhetada mais agressiva e bends rápidos; mantenha o controle de ruído com a mão direita nas pausas.",
        "missing_features_keys": ["noise_gate", "eq_3_band"],
        "clarification_question": None,
        "patch": {
            "type_slot": 8,  # Wo Stone Coral OD
            "gain": 80,
            "tone": 56,
            "mod": 50,
            "delay_time": 48,
            "delay_fb": 28,
            "delay_mix": 20,
            "reverb": 36,
            "ir_cab_slot": 3,  # Marshall 1960AV 4x12
            "volume": 74,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "estranged_solo",
        "keywords": ["estranged", "estranged solo", "guns n roses estranged"],
        "section_keywords": ["solo", "lead", "principal"],
        "song_name": "Estranged",
        "artist": "Guns N' Roses (Slash)",
        "section": "Solos Principais (Woman Tone)",
        "tone_type": "lead_sustain",
        "target_pickup": "humbucker",
        "target_position": "neck",
        "original_tuning": "Eb Standard (1/2 tom abaixo)",
        "original_rig": "Gibson Les Paul (captador do braço com Tone fechado em 4–5) + Marshall Silver Jubilee / JCM800 + 4x12 Vintage 30 + Delay e Reverb amplo.",
        "analysis_summary": (
            "Um dos timbres mais líquidos e aveludados de Slash: médios cheios, agudos bem arredondados, "
            "ataque macio de captador do braço e cauda espacial que sustenta os bends lentos e melódicos."
        ),
        "recommended_guitar_setup": (
            "Captador Humbucker no BRAÇO (Neck), Volume em 10 e Tone da guitarra fechado em 4–5. "
            "Afinação original: Eb Standard (1/2 tom abaixo)."
        ),
        "dynamics_notes": "Toque com palhetada suave nos trechos líricos e deixe o sustain + delay conectarem as frases longas.",
        "missing_features_keys": ["compressor", "eq_3_band", "reverb_decay_tone"],
        "clarification_question": (
            "Este ajuste foca nos solos principais de Estranged. Deseja alternar para o timbre limpo das seções de arpejo/intro?"
        ),
        "patch": {
            "type_slot": 8,  # Wo Stone Coral OD
            "gain": 70,
            "tone": 36,
            "mod": 50,
            "delay_time": 56,
            "delay_fb": 34,
            "delay_mix": 26,
            "reverb": 45,
            "ir_cab_slot": 3,  # Marshall 1960AV 4x12
            "volume": 72,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "estranged_clean",
        "keywords": ["estranged clean", "estranged intro", "estranged limpa", "estranged arpejo"],
        "section_keywords": ["clean", "intro", "limpa", "arpejo"],
        "song_name": "Estranged",
        "artist": "Guns N' Roses (Slash)",
        "section": "Seções Limpas / Arpejos",
        "tone_type": "clean",
        "target_pickup": "humbucker",
        "target_position": "neck",
        "original_tuning": "Eb Standard (1/2 tom abaixo)",
        "original_rig": "Les Paul no braço em canal limpo quente + chorus sutil e reverb amplo de estúdio.",
        "analysis_summary": "Clean quente e envolvente com chorus discreto e ambiência generosa para acompanhar o piano.",
        "recommended_guitar_setup": "Captador do BRAÇO, Volume em 8–9 e Tone em 7–8. Afinação: Eb Standard.",
        "dynamics_notes": "Dedilhado ou palhetada leve para manter o som aberto e limpo.",
        "missing_features_keys": ["compressor", "reverb_decay_tone"],
        "clarification_question": None,
        "patch": {
            "type_slot": 2,  # US Gold 100 Clean
            "gain": 20,
            "tone": 54,
            "mod": 28,
            "delay_time": 48,
            "delay_fb": 22,
            "delay_mix": 16,
            "reverb": 46,
            "ir_cab_slot": 4,  # Marshall 1960A T75 La610
            "volume": 74,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "hotel_california_solo",
        "keywords": ["hotel california", "eagles", "don felder", "joe walsh"],
        "section_keywords": ["solo", "duelo", "outro"],
        "song_name": "Hotel California",
        "artist": "Eagles (Don Felder & Joe Walsh)",
        "section": "Solo Final (Duelo de Guitarras)",
        "tone_type": "overdrive",
        "target_pickup": "humbucker",
        "target_position": "bridge",
        "original_tuning": "E Standard",
        "original_rig": "Les Paul 1959 (Felder) + Fender Telecaster (Walsh) em amplificadores Fender Tweed Deluxe e Marshall com overdrive orgânico e reverb de estúdio.",
        "analysis_summary": (
            "Overdrive clássico dos anos 70: ganho médio, dinâmica muito sensível à palhetada, "
            "médios encorpados e definição cristalina nos arpejos e harmonias em terças no final."
        ),
        "recommended_guitar_setup": (
            "Captador da PONTE (Bridge) para o brilho cortante (estilo Walsh) ou BRAÇO/MEIO para calor "
            "(estilo Felder). Volume em 9–10 e Tone em 8. Afinação: E Standard."
        ),
        "dynamics_notes": (
            "Não exagere no GAIN: o segredo de Hotel California está na clareza das notas e na articulação dos bends "
            "sem comprimir demais o ataque."
        ),
        "missing_features_keys": ["compressor", "eq_3_band"],
        "clarification_question": None,
        "patch": {
            "type_slot": 4,  # Doctor3 B (Overdrive articulado classic rock)
            "gain": 58,
            "tone": 56,
            "mod": 50,  # OFF
            "delay_time": 42,
            "delay_fb": 22,
            "delay_mix": 16,
            "reverb": 30,
            "ir_cab_slot": 6,  # Soldano 2x12 (equilibrado para overdrive classic rock)
            "volume": 72,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "comfortably_numb_solo",
        "keywords": ["comfortably numb", "pink floyd", "david gilmour", "gilmour"],
        "section_keywords": ["solo", "solo 2", "segundo solo", "outro"],
        "song_name": "Comfortably Numb",
        "artist": "Pink Floyd (David Gilmour)",
        "section": "Solo 2 (Outro Épico)",
        "tone_type": "lead_sustain",
        "target_pickup": "single_coil",
        "target_position": "bridge",
        "original_tuning": "E Standard",
        "original_rig": "Fender Black Strat (Single-Coil Ponte SSL-5) + Big Muff Ram's Head + Electric Mistress Flanger + Hiwatt DR103 + Delay de fita/digital.",
        "analysis_summary": (
            "Sustain monumental e encorpado com ambiência espacial ampla e leve modulação flutuante. "
            "Equilibra saturação densa com grande definição de nota em bends expressivos."
        ),
        "recommended_guitar_setup": (
            "Ideal com Stratocaster no captador da PONTE (Single-Coil) e Tone em 7–8. Se usar Humbucker, "
            "mantenha o Tone da guitarra aberto em 10 para preservar o recorte nos médios-altos. Afinação: E Standard."
        ),
        "dynamics_notes": (
            "Explore o volume da guitarra entre 8 e 10 para variar a intensidade entre frases suaves e picos do solo."
        ),
        "missing_features_keys": ["flanger", "compressor", "dedicated_overdrive_pedal", "reverb_decay_tone"],
        "clarification_question": (
            "Este ajuste foca no Solo 2 (mais saturado e espacial). Deseja uma variação mais limpa/crunch para o Solo 1?"
        ),
        "patch": {
            "type_slot": 8,  # Wo Stone Coral OD (sustain denso substituindo Big Muff + Hiwatt)
            "gain": 78,
            "tone": 48,
            "mod": 34,  # Chorus sutil (~21%) para evocar a textura do Electric Mistress
            "delay_time": 62,
            "delay_fb": 42,
            "delay_mix": 36,
            "reverb": 48,
            "ir_cab_slot": 4,  # Marshall 1960A T75 La610 (aberto e espacial)
            "volume": 72,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "still_loving_you_solo",
        "keywords": ["still loving you", "scorpions", "matthias jabs"],
        "section_keywords": ["solo", "lead", "distorcao", "final"],
        "song_name": "Still Loving You",
        "artist": "Scorpions (Matthias Jabs)",
        "section": "Solo Principal / Lead",
        "tone_type": "lead_sustain",
        "target_pickup": "humbucker",
        "target_position": "bridge",
        "original_tuning": "E Standard",
        "original_rig": "Gibson Explorer / Fender Strat com Humbucker na ponte + Marshall JCM800 + Delay e Reverb de arena anos 80.",
        "analysis_summary": (
            "Hard rock melódico dos anos 80: distorção focada nos médios, ataque definido, "
            "sustain fluido e cauda de delay + reverb com clima de power ballad."
        ),
        "recommended_guitar_setup": (
            "Captador Humbucker na PONTE com Volume e Tone em 10 para harmônicos artificiais e clareza nos ligados. "
            "Afinação: E Standard."
        ),
        "dynamics_notes": "Use vibrato expressivo nas notas sustentadas e evite exceder MIX do delay para não embolar frases rápidas.",
        "missing_features_keys": ["noise_gate", "eq_3_band"],
        "clarification_question": (
            "Quer também o timbre da Introdução/Base Limpa com chorus (que usa preamp limpo em vez de distorção)?"
        ),
        "patch": {
            "type_slot": 6,  # Day Tripper OD (Distortion hard rock clássico anos 80)
            "gain": 76,
            "tone": 58,
            "mod": 50,
            "delay_time": 52,
            "delay_fb": 34,
            "delay_mix": 28,
            "reverb": 44,
            "ir_cab_slot": 3,  # Marshall 1960AV 4x12
            "volume": 72,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "still_loving_you_clean",
        "keywords": ["still loving you clean", "still loving you intro", "still loving you base", "still loving you limpa"],
        "section_keywords": ["clean", "intro", "base", "limpa", "arpejo"],
        "song_name": "Still Loving You",
        "artist": "Scorpions",
        "section": "Introdução / Base Limpa",
        "tone_type": "clean",
        "target_pickup": "single_coil",
        "target_position": "neck",
        "original_tuning": "E Standard",
        "original_rig": "Guitarra limpa com chorus estéreo anos 80 e reverb amplo.",
        "analysis_summary": "Clean cristalino e envolvente com chorus moderado e reverb suave para destacar os arpejos lentos.",
        "recommended_guitar_setup": "Captador do BRAÇO ou posição intermediária (Braço+Meio em Strat), Volume em 9 e Tone em 8–9.",
        "dynamics_notes": "Toque com palhetada leve e uniforme para evitar saturar o preamp limpo.",
        "missing_features_keys": ["compressor", "reverb_decay_tone"],
        "clarification_question": None,
        "patch": {
            "type_slot": 2,  # US Gold 100 Clean
            "gain": 18,
            "tone": 62,
            "mod": 26,  # Chorus suave-médio
            "delay_time": 46,
            "delay_fb": 20,
            "delay_mix": 14,
            "reverb": 46,
            "ir_cab_slot": 4,  # Marshall 1960A T75 La610
            "volume": 75,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "nothing_else_matters_solo",
        "keywords": ["nothing else matters", "metallica", "james hetfield", "kirk hammett"],
        "section_keywords": ["solo", "distorcao", "lead", "final"],
        "song_name": "Nothing Else Matters",
        "artist": "Metallica (James Hetfield)",
        "section": "Solo Final",
        "tone_type": "high_gain",
        "target_pickup": "humbucker",
        "target_position": "bridge",
        "original_tuning": "E Standard",
        "original_rig": "ESP Explorer (EMG 81/60) + Mesa Boogie Mark IIC+ / Triaxis + 4x12 Mesa Oversized.",
        "analysis_summary": (
            "Solo encorpado, pesado e com sustain firme nos graves e médios-graves, mantendo clareza emocional "
            "sem soar excessivamente agudo."
        ),
        "recommended_guitar_setup": (
            "Captador Humbucker da PONTE com Volume em 10 e Tone em 8–9. Afinação: E Standard."
        ),
        "dynamics_notes": "Ataque firme nos bends duplos e notas longas; segure a vibração das cordas soltas para manter o timbre limpo.",
        "missing_features_keys": ["noise_gate", "eq_3_band"],
        "clarification_question": (
            "Este preset é para o Solo Final distorcido. Prefere o timbre da Introdução/Arpejo Limpo (estilo Roland JC-120 com chorus)?"
        ),
        "patch": {
            "type_slot": 8,  # Wo Stone Coral OD (encorpado e denso)
            "gain": 76,
            "tone": 50,
            "mod": 50,
            "delay_time": 50,
            "delay_fb": 28,
            "delay_mix": 22,
            "reverb": 38,
            "ir_cab_slot": 7,  # Peavey 5150 + Mesa Oversized 4x12
            "volume": 72,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "nothing_else_matters_clean",
        "keywords": ["nothing else matters clean", "nothing else matters intro", "nothing else matters arpejo", "nothing else matters limpa"],
        "section_keywords": ["clean", "intro", "arpejo", "limpa", "dedilhado"],
        "song_name": "Nothing Else Matters",
        "artist": "Metallica",
        "section": "Introdução / Arpejo Limpo",
        "tone_type": "clean",
        "target_pickup": "humbucker",
        "target_position": "neck",
        "original_tuning": "E Standard",
        "original_rig": "ESP / EMG 60 (Braço) + Roland JC-120 Jazz Chorus com chorus característico e reverb limpo.",
        "analysis_summary": (
            "Clean extremamente transparente com chorus suave e reverb espacial, reproduzindo a assinatura "
            "do Roland JC-120 dentro dos limites do Cube Baby."
        ),
        "recommended_guitar_setup": (
            "Captador do BRAÇO (Neck) com Volume em 9–10 e Tone em 8. Dedilhado com dedos ou palheta macia. Afinação: E Standard."
        ),
        "dynamics_notes": "Deixe as cordas soltas soarem juntas; evite excesso de REVERB para manter definição harmônica.",
        "missing_features_keys": ["compressor", "reverb_decay_tone"],
        "clarification_question": None,
        "patch": {
            "type_slot": 1,  # Power-Zone Clean (alto headroom estilo JC-120)
            "gain": 16,
            "tone": 60,
            "mod": 24,  # Chorus claro
            "delay_time": 40,
            "delay_fb": 15,
            "delay_mix": 0,  # Delay desligado para fidelidade ao arpejo
            "reverb": 42,
            "ir_cab_slot": 2,  # Line 6 Vetta 1x12 (focado e limpo)
            "volume": 76,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "molchat_doma_postpunk",
        "keywords": ["molchat doma", "sudno", "kletka", "toska", "post punk", "post-punk", "coldwave"],
        "section_keywords": ["solo", "riff", "base", "melodia"],
        "song_name": "Sudno / Estilo Molchat Doma",
        "artist": "Molchat Doma",
        "section": "Melodia / Solo Post-Punk",
        "tone_type": "clean",
        "target_pickup": "single_coil",
        "target_position": "bridge",
        "original_tuning": "E Standard",
        "original_rig": "Guitarra single-coil/brilhante + amplificador limpo frio + Chorus pronunciado (estilo CE-2/Small Clone) + Reverb amplo.",
        "analysis_summary": (
            "Estética coldwave/post-punk soviético: timbre limpo-frio com leve estalo de palheta, "
            "chorus bem evidente e reverb profundo que cria atmosfera melancólica e distante."
        ),
        "recommended_guitar_setup": (
            "Captador da PONTE ou posição intermediária (Single-Coil ideal), Tone da guitarra em 9–10 para manter "
            "o brilho metálico característico. Afinação: E Standard."
        ),
        "dynamics_notes": "Palhetada seca e constante (downstrokes/alternada firme), deixando o chorus e o reverb criarem a largura sonora.",
        "missing_features_keys": ["reverb_decay_tone", "eq_3_band"],
        "clarification_question": None,
        "patch": {
            "type_slot": 1,  # Power-Zone Clean
            "gain": 22,
            "tone": 66,
            "mod": 16,  # Chorus intenso (~63%)
            "delay_time": 34,
            "delay_fb": 24,
            "delay_mix": 18,
            "reverb": 62,
            "ir_cab_slot": 2,  # Line 6 Vetta 1x12 (mais focado e frio)
            "volume": 75,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
    {
        "id": "kino_postpunk",
        "keywords": ["kino", "viktor tsoi", "tsoi", "gruppa krovi", "spokoynaya noch", "kasparyan", "pachka sigaret"],
        "section_keywords": ["solo", "melodia", "riff", "base"],
        "song_name": "Gruppa Krovi / Spokoynaya Noch",
        "artist": "Kino (Yuri Kasparyan)",
        "section": "Solo / Linha Melódica Principal",
        "tone_type": "crunch",
        "target_pickup": "single_coil",
        "target_position": "bridge",
        "original_tuning": "E Standard",
        "original_rig": "Yamaha SG / Stratocaster + amp limpo/leve crunch + Chorus anos 80 + Delay rítmico e Reverb moderado.",
        "analysis_summary": (
            "Timbre icônico do post-punk russo dos anos 80: base limpa à beira do crunch com ataque definido, "
            "chorus melódico e delay discreto que destaca as linhas de nota única de Yuri Kasparyan."
        ),
        "recommended_guitar_setup": (
            "Captador da PONTE ou MEIO com Volume em 9–10 e Tone em 8–9. Em Humbuckers, abaixe ligeiramente o "
            "Volume da guitarra para 8 para manter o timbre estalado. Afinação: E Standard."
        ),
        "dynamics_notes": "Articulação limpa nota por nota com palhetada próxima à ponte para realçar o brilho anos 80.",
        "missing_features_keys": ["compressor", "tap_tempo"],
        "clarification_question": None,
        "patch": {
            "type_slot": 2,  # US Gold 100 Clean empurrado (ou edge of breakup)
            "gain": 34,
            "tone": 64,
            "mod": 22,  # Chorus marcante (~49%)
            "delay_time": 46,
            "delay_fb": 28,
            "delay_mix": 24,
            "reverb": 42,
            "ir_cab_slot": 4,  # Marshall 1960A T75 La610
            "volume": 74,
            "footswitch_c_preamp": True,
            "footswitch_b_mod_delay": True,
            "footswitch_a_reverb_ir": True,
        },
    },
]

# Perfis determinísticos por estilo/intenção para qualquer música fora do catálogo curado
STYLE_FALLBACK_PROFILES: Dict[str, Dict[str, Any]] = {
    "clean": {
        "tone_type": "clean",
        "label": "Guitarra Limpa / Clean Cristalino",
        "analysis_summary": "Base limpa com alto headroom, brilho controlado e ambiência equilibrada.",
        "recommended_guitar_setup": "Captador do BRAÇO ou posição intermediária, Volume em 9–10 e Tone em 8.",
        "dynamics_notes": "Palhetada leve e controlada para manter o som aberto sem distorção indesejada.",
        "missing_features_keys": ["compressor", "reverb_decay_tone"],
        "patch": {
            "type_slot": 1,
            "gain": 20,
            "tone": 58,
            "mod": 32,
            "delay_time": 44,
            "delay_fb": 20,
            "delay_mix": 12,
            "reverb": 38,
            "ir_cab_slot": 4,
            "volume": 76,
        },
    },
    "crunch": {
        "tone_type": "crunch",
        "label": "Blues / Classic Rock Crunch",
        "analysis_summary": "Saturação leve e orgânica que limpa quando você reduz a força da palhetada ou o volume da guitarra.",
        "recommended_guitar_setup": "Captador do BRAÇO (blues quente) ou PONTE (rock crunch), Tone em 8.",
        "dynamics_notes": "Explore a dinâmica da mão direita para alternar entre limpo e crunch sem trocar de preset.",
        "missing_features_keys": ["dedicated_overdrive_pedal", "eq_3_band"],
        "patch": {
            "type_slot": 3,
            "gain": 46,
            "tone": 54,
            "mod": 50,
            "delay_time": 38,
            "delay_fb": 20,
            "delay_mix": 14,
            "reverb": 28,
            "ir_cab_slot": 6,
            "volume": 74,
        },
    },
    "overdrive": {
        "tone_type": "overdrive",
        "label": "Overdrive Clássico / Solo Melódico",
        "analysis_summary": "Overdrive encorpado com médios presentes para cortar na mixagem e boa definição de bends.",
        "recommended_guitar_setup": "Captador da PONTE ou BRAÇO, Volume em 10 e Tone em 7–9.",
        "dynamics_notes": "Mantenha controle de ataque e vibrato firme; o delay discreto preenche espaços sem embolar.",
        "missing_features_keys": ["compressor", "eq_3_band"],
        "patch": {
            "type_slot": 5,
            "gain": 64,
            "tone": 52,
            "mod": 50,
            "delay_time": 48,
            "delay_fb": 26,
            "delay_mix": 20,
            "reverb": 32,
            "ir_cab_slot": 3,
            "volume": 72,
        },
    },
    "high_gain": {
        "tone_type": "high_gain",
        "label": "High Gain / Metal & Hard Rock Pesado",
        "analysis_summary": "Alta saturação com graves firmes em gabinete 4x12, voltado para riffs pesados e palm-muting.",
        "recommended_guitar_setup": "Captador Humbucker na PONTE com Volume e Tone em 10.",
        "dynamics_notes": "Sem Noise Gate interno, abafe as cordas com ambas as mãos nas pausas para evitar ruído.",
        "missing_features_keys": ["noise_gate", "eq_3_band"],
        "patch": {
            "type_slot": 9,
            "gain": 80,
            "tone": 54,
            "mod": 50,
            "delay_time": 42,
            "delay_fb": 20,
            "delay_mix": 0,
            "reverb": 18,
            "ir_cab_slot": 7,
            "volume": 70,
        },
    },
    "lead_sustain": {
        "tone_type": "lead_sustain",
        "label": "Solo com Sustain / Lead Expressivo",
        "analysis_summary": "Distorção cremosa com sustain prolongado, delay espacial e reverb moderado para solos cantados.",
        "recommended_guitar_setup": "Captador Humbucker na PONTE (ataque) ou BRAÇO (cremoso), Volume em 10 e Tone em 7–9.",
        "dynamics_notes": "Deixe as notas respirarem; use o delay para conectar frases longas.",
        "missing_features_keys": ["compressor", "noise_gate", "reverb_decay_tone"],
        "patch": {
            "type_slot": 8,
            "gain": 76,
            "tone": 50,
            "mod": 50,
            "delay_time": 54,
            "delay_fb": 32,
            "delay_mix": 26,
            "reverb": 40,
            "ir_cab_slot": 3,
            "volume": 72,
        },
    },
}


class ToneEngine:
    """Motor principal de análise musical e geração determinística de patches para o Cube Baby."""

    def match_curated_profile(self, query: str) -> Optional[Dict[str, Any]]:
        norm = _normalize_text(query)
        wants_clean = any(tok in norm for tok in ["clean", "limp", "arpejo", "intro", "dedilhado", "base limpa"])
        wants_outro = any(tok in norm for tok in ["outro", "solo final", "final"])

        # Prioridade para sub-variações explícitas (ex.: Still Loving You intro clean, November Rain outro)
        if "november rain" in norm and wants_outro:
            return next(p for p in CURATED_PROFILES if p["id"] == "november_rain_outro")
        if "still loving you" in norm and wants_clean:
            return next(p for p in CURATED_PROFILES if p["id"] == "still_loving_you_clean")
        if "nothing else matters" in norm and wants_clean:
            return next(p for p in CURATED_PROFILES if p["id"] == "nothing_else_matters_clean")
        if "estranged" in norm and wants_clean:
            return next(p for p in CURATED_PROFILES if p["id"] == "estranged_clean")

        best_profile: Optional[Dict[str, Any]] = None
        best_score = 0
        for profile in CURATED_PROFILES:
            score = 0
            for kw in profile["keywords"]:
                if kw in norm:
                    score += len(kw) * 2
            if score > best_score:
                best_score = score
                best_profile = profile
        return best_profile if best_score > 0 else None

    def infer_style_category(self, query: str) -> str:
        norm = _normalize_text(query)
        if any(w in norm for w in ["metal", "thrash", "heavy", "djent", "high gain", "megadeth", "slayer", "pantera", "iron maiden", "riff pesado"]):
            return "high_gain"
        if any(w in norm for w in ["clean", "limp", "jazz", "arpejo", "dedilhado", "chorus", "shoegaze", "ambient", "smiths", "cure"]):
            return "clean"
        if any(w in norm for w in ["blues", "crunch", "srv", "hendrix", "bb king", "john mayer", "ac/dc", "acdc"]):
            return "crunch"
        if any(w in norm for w in ["solo", "sustain", "lead", "balada", "ballad", "slash", "gilmour", "gary moore"]):
            return "lead_sustain"
        return "overdrive"

    def apply_guitar_compensation(
        self,
        base_patch: CubeBabyPatch,
        guitar: GuitarContext,
        target_pickup: Optional[str] = None,
        target_position: Optional[str] = None,
    ) -> Tuple[CubeBabyPatch, List[str]]:
        """Aplica compensações determinísticas no patch real conforme captador, posição e afinação."""
        patch = CubeBabyPatch.from_dict(base_patch.to_dict())
        adjustments: List[str] = []

        # 1. Compensação de tipo de captador
        if guitar.pickup_type == "single_coil":
            if target_pickup == "humbucker":
                patch.gain += 10
                patch.tone -= 12
                adjustments.append(
                    "Compensação Single-Coil → Referência Humbucker: +10% GAIN para recuperar sustain e "
                    "-12% TONE para suavizar o brilho característico dos single-coils."
                )
            elif patch.gain >= 75:
                patch.gain -= 5
                adjustments.append(
                    "Proteção contra ruído em Single-Coil: -5% GAIN para reduzir hum de 60Hz (o Cube Baby não possui Noise Gate)."
                )
        elif guitar.pickup_type == "humbucker" and target_pickup == "single_coil":
            patch.gain -= 6
            patch.tone += 10
            adjustments.append(
                "Compensação Humbucker → Referência Single-Coil: -6% GAIN e +10% TONE para recuperar estalo e definição."
            )
        elif guitar.pickup_type == "active_humbucker":
            patch.gain -= 10
            patch.tone -= 4
            adjustments.append(
                "Compensação Captador Ativo (ex.: EMG): -10% GAIN e -4% TONE devido ao sinal de entrada mais alto."
            )
        elif guitar.pickup_type == "p90":
            patch.tone -= 5
            adjustments.append(
                "Compensação P90: -5% TONE para equilibrar os médios-agudos marcantes do P90."
            )

        # 2. Compensação de posição do seletor
        if target_position == "neck" and guitar.pickup_position == "bridge":
            patch.tone -= 10
            adjustments.append(
                "Compensação Seletor (Ponte → Referência Braço): -10% TONE no Cube Baby (e recomenda-se fechar o Tone da guitarra para ~7)."
            )
        elif target_position == "bridge" and guitar.pickup_position == "neck":
            patch.tone += 10
            adjustments.append(
                "Compensação Seletor (Braço → Referência Ponte): +10% TONE no Cube Baby para recuperar ataque e presença."
            )

        # 3. Compensação de afinações mais graves
        tuning_norm = _normalize_text(guitar.tuning)
        if any(t in tuning_norm for t in ["drop d", "drop c", "d standard", "c standard", "7 cordas"]):
            patch.gain -= 4
            patch.tone += 6
            adjustments.append(
                f"Compensação de Afinação ({guitar.tuning}): -4% GAIN e +6% TONE para manter definição nos graves sem embolar."
            )

        patch.validate()
        return patch, adjustments

    def generate(self, query: str, guitar_context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """Gera análise completa, patch validado e instruções físicas a partir do pedido do usuário."""
        guitar = GuitarContext.from_dict(guitar_context)
        curated = self.match_curated_profile(query)

        if curated:
            base_patch = CubeBabyPatch.from_dict(curated["patch"])
            final_patch, guitar_adjustments = self.apply_guitar_compensation(
                base_patch,
                guitar,
                target_pickup=curated.get("target_pickup"),
                target_position=curated.get("target_position"),
            )
            compensations = [
                {
                    "feature": UNSUPPORTED_HARDWARE_FEATURES[k]["label"],
                    "limitation": UNSUPPORTED_HARDWARE_FEATURES[k]["status"],
                    "strategy": UNSUPPORTED_HARDWARE_FEATURES[k]["compensation"],
                }
                for k in curated.get("missing_features_keys", [])
                if k in UNSUPPORTED_HARDWARE_FEATURES
            ]
            return {
                "matched_catalog": True,
                "engine_source": "offline_curated",
                "song_name": curated["song_name"],
                "artist": curated["artist"],
                "section": curated["section"],
                "tone_type": curated["tone_type"],
                "original_tuning": curated["original_tuning"],
                "original_rig": curated["original_rig"],
                "analysis_summary": curated["analysis_summary"],
                "recommended_guitar_setup": curated["recommended_guitar_setup"],
                "dynamics_notes": curated["dynamics_notes"],
                "guitar_context": guitar.to_dict(),
                "guitar_adjustments": guitar_adjustments,
                "hardware_compensations": compensations,
                "signal_chain": SIGNAL_CHAIN_ORDER,
                "patch": final_patch.to_dict(),
                "physical_instructions": final_patch.generate_physical_instructions(target_slot="A"),
                "clarification_question": curated.get("clarification_question"),
                "limitations_notice": None,
            }

        # Fallback honesto e determinístico quando a música não está na base offline curada
        style_key = self.infer_style_category(query)
        style_profile = STYLE_FALLBACK_PROFILES[style_key]
        base_patch = CubeBabyPatch.from_dict(style_profile["patch"])
        final_patch, guitar_adjustments = self.apply_guitar_compensation(base_patch, guitar)
        compensations = [
            {
                "feature": UNSUPPORTED_HARDWARE_FEATURES[k]["label"],
                "limitation": UNSUPPORTED_HARDWARE_FEATURES[k]["status"],
                "strategy": UNSUPPORTED_HARDWARE_FEATURES[k]["compensation"],
            }
            for k in style_profile.get("missing_features_keys", [])
            if k in UNSUPPORTED_HARDWARE_FEATURES
        ]

        return {
            "matched_catalog": False,
            "engine_source": "offline_heuristic",
            "song_name": query.strip()[:80] or style_profile["label"],
            "artist": "Referência não catalogada offline",
            "section": "Configuração Base Estimada",
            "tone_type": style_profile["tone_type"],
            "original_tuning": guitar.tuning,
            "original_rig": (
                "Gravação específica não consta na base offline auditada. Aplicada base de engenharia "
                f"determinística para categoria: {style_profile['label']}."
            ),
            "analysis_summary": style_profile["analysis_summary"],
            "recommended_guitar_setup": style_profile["recommended_guitar_setup"],
            "dynamics_notes": style_profile["dynamics_notes"],
            "guitar_context": guitar.to_dict(),
            "guitar_adjustments": guitar_adjustments,
            "hardware_compensations": compensations,
            "signal_chain": SIGNAL_CHAIN_ORDER,
            "patch": final_patch.to_dict(),
            "physical_instructions": final_patch.generate_physical_instructions(target_slot="A"),
            "clarification_question": (
                "Para refinar este timbre com precisão, qual trecho específico (intro limpa, base crunch ou solo) "
                "e qual nível de ganho/ambiência você busca? Configure sua chave no botão IA Online no topo para gerar presets de qualquer música do mundo."
            ),
            "limitations_notice": (
                "Transparência: esta música não está no catálogo offline verificado. Os parâmetros acima são um ponto "
                "de partida técnico baseado no estilo inferido — não inventamos dados fictícios da gravação original."
            ),
        }


def seed_default_presets(store: Any) -> int:
    """Popula a biblioteca local com os presets de referência auditados caso o banco esteja vazio."""
    if store.count() > 0:
        return 0
    engine = ToneEngine()
    seed_ids = [
        "november_rain_solo",
        "estranged_solo",
        "hotel_california_solo",
        "comfortably_numb_solo",
        "still_loving_you_solo",
        "nothing_else_matters_clean",
        "nothing_else_matters_solo",
        "molchat_doma_postpunk",
        "kino_postpunk",
    ]
    created = 0
    for profile in CURATED_PROFILES:
        if profile["id"] not in seed_ids:
            continue
        patch = CubeBabyPatch.from_dict(profile["patch"])
        store.create_preset(
            {
                "song_name": profile["song_name"],
                "artist": profile["artist"],
                "section": profile["section"],
                "tone_type": profile["tone_type"],
                "patch": patch.to_dict(),
                "guitar_context": {
                    "guitar_model": "Referência Original",
                    "pickup_type": profile.get("target_pickup", "humbucker"),
                    "pickup_position": profile.get("target_position", "bridge"),
                    "tuning": profile.get("original_tuning", "E Standard"),
                },
                "analysis": {
                    "original_rig": profile["original_rig"],
                    "analysis_summary": profile["analysis_summary"],
                    "recommended_guitar_setup": profile["recommended_guitar_setup"],
                    "dynamics_notes": profile["dynamics_notes"],
                    "physical_instructions": patch.generate_physical_instructions(target_slot="A"),
                },
                "notes": f"Preset de referência auditado — {PREAMP_MODELS[patch.type_slot]['name']} + {IR_CAB_MODELS[patch.ir_cab_slot]['name']}.",
                "source": "curated_seed",
            }
        )
        created += 1
    return created
