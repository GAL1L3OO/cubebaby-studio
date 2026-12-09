"""Construtor de Pedaleira Personalizada (Stompbox Builder) com biblioteca ampliada de pedais modificados.

Permite montar presets customizados escolhendo blocos musicais de pedais/amps/gabinetes
(ex.: Klon Boost, Tube Screamer TS808, Blues Breaker, RAT, Big Muff Fuzz Mod, Brown Sound Phaser,
Doubler, Dotted Delay, Shoegaze Wash) ou carregar Rigs Modificados em 1 clique — compilando tudo
de forma 100% determinística para os 10 controles físicos reais da Cuvave Cube Baby.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from cubebaby_studio.hardware import CubeBabyPatch, IR_CAB_MODELS, PREAMP_MODELS, clamp_int

PEDALBOARD_BLOCKS: Dict[str, List[Dict[str, Any]]] = {
    "amp_drive": [
        {
            "id": "boss_bd2_blues_driver",
            "name": "Boss BD-2 Blues Driver (Coringa)",
            "subtitle": "Overdrive versátil: vai de crunch leve dinâmico até quase fuzz",
            "tone_type": "overdrive",
            "type_slot": 4,
            "gain": 54,
            "tone": 56,
            "default_ir": 6,
        },
        {
            "id": "fulltone_ocd",
            "name": "Fulltone OCD (Valvulado Encorpado)",
            "subtitle": "Overdrive/distorção clássico para bases encorpadas com resposta valvulada",
            "tone_type": "overdrive",
            "type_slot": 5,
            "gain": 64,
            "tone": 54,
            "default_ir": 3,
        },
        {
            "id": "xotic_ep_booster",
            "name": "Xotic EP Booster (Always-On Presence)",
            "subtitle": "Pré-boost quente sempre ligado para dar corpo, brilho e presença ao clean",
            "tone_type": "clean",
            "type_slot": 2,
            "gain": 30,
            "tone": 64,
            "default_ir": 4,
        },
        {
            "id": "ibanez_ts9_ts808",
            "name": "Ibanez Tube Screamer (TS9 / TS808)",
            "subtitle": "Empurra médios em solos e aperta amplificadores de alto ganho",
            "tone_type": "crunch",
            "type_slot": 3,
            "gain": 50,
            "tone": 54,
            "default_ir": 6,
        },
        {
            "id": "proco_rat2",
            "name": "ProCo RAT 2 (Crunch Sujo → Quase Fuzz)",
            "subtitle": "Distorção versátil que entrega de crunch áspero a saturação densa",
            "tone_type": "overdrive",
            "type_slot": 6,
            "gain": 72,
            "tone": 48,
            "default_ir": 5,
        },
        {
            "id": "jc120_clean",
            "name": "Clean Cristalino (JC-120 Style)",
            "subtitle": "Alto headroom, transparente para arpejos e post-punk",
            "tone_type": "clean",
            "type_slot": 1,
            "gain": 16,
            "tone": 60,
            "default_ir": 2,
        },
        {
            "id": "fender_sparkle",
            "name": "American Tube Clean (Twin Style)",
            "subtitle": "Clean quente com brilho cristalino nas altas",
            "tone_type": "clean",
            "type_slot": 2,
            "gain": 22,
            "tone": 62,
            "default_ir": 4,
        },
        {
            "id": "jazz_warm_clean",
            "name": "Jazz Archtop Clean (Aveludado)",
            "subtitle": "Agudos fechados, graves redondos para acordes limpos",
            "tone_type": "clean",
            "type_slot": 1,
            "gain": 14,
            "tone": 34,
            "default_ir": 2,
        },
        {
            "id": "funk_glass_clean",
            "name": "Funk Glass Clean (Estalado & Seco)",
            "subtitle": "Ataque rápido e brilho recortado para grooves limpos",
            "tone_type": "clean",
            "type_slot": 2,
            "gain": 20,
            "tone": 74,
            "default_ir": 2,
        },
        {
            "id": "klon_transparent_od",
            "name": "Transparent Boost / Klon Mod",
            "subtitle": "Edge-of-breakup dinâmico que respeita o timbre da guitarra",
            "tone_type": "crunch",
            "type_slot": 3,
            "gain": 34,
            "tone": 56,
            "default_ir": 6,
        },
        {
            "id": "tubescreamer_blues",
            "name": "Tube Screamer TS808 Mod (Blues)",
            "subtitle": "Médios macios e saturação cremosa para blues-rock",
            "tone_type": "crunch",
            "type_slot": 3,
            "gain": 48,
            "tone": 50,
            "default_ir": 6,
        },
        {
            "id": "blues_breaker_crunch",
            "name": "Blues Breaker Crunch (Vintage)",
            "subtitle": "Crunch aberto e articulado com dinâmica sensível à palheta",
            "tone_type": "crunch",
            "type_slot": 4,
            "gain": 46,
            "tone": 58,
            "default_ir": 4,
        },
        {
            "id": "marshall_crunch",
            "name": "Plexi / JCM800 Classic Rock Crunch",
            "subtitle": "Ataque britânico definido para bases e solos anos 70",
            "tone_type": "overdrive",
            "type_slot": 4,
            "gain": 58,
            "tone": 56,
            "default_ir": 3,
        },
        {
            "id": "acdc_dirty_rhythm",
            "name": "British Rhythm Crunch (Seco)",
            "subtitle": "Mordida seca e cortante para riffs de acordes abertos",
            "tone_type": "overdrive",
            "type_slot": 4,
            "gain": 52,
            "tone": 64,
            "default_ir": 3,
        },
        {
            "id": "boogie_overdrive",
            "name": "Boogie Mark Lead Overdrive",
            "subtitle": "Médios-graves encorpados com sustentação suave",
            "tone_type": "overdrive",
            "type_slot": 5,
            "gain": 66,
            "tone": 52,
            "default_ir": 6,
        },
        {
            "id": "rat_gritty_dist",
            "name": "ProCo RAT Mod (Grunge / Alt-Rock)",
            "subtitle": "Distorção áspera e granulada para rock alternativo anos 90",
            "tone_type": "overdrive",
            "type_slot": 6,
            "gain": 70,
            "tone": 46,
            "default_ir": 5,
        },
        {
            "id": "hardrock_80s",
            "name": "80s Arena Hard Rock (Hot-Rodded)",
            "subtitle": "Grão clássico de arena para riffs e solos cortantes",
            "tone_type": "lead_sustain",
            "type_slot": 6,
            "gain": 76,
            "tone": 58,
            "default_ir": 3,
        },
        {
            "id": "slash_sustain",
            "name": "Liquid Lead Sustain (Woman Tone Mod)",
            "subtitle": "Distorção densa e quente com sustain longo para bends",
            "tone_type": "lead_sustain",
            "type_slot": 8,
            "gain": 72,
            "tone": 40,
            "default_ir": 3,
        },
        {
            "id": "bigmuff_fuzz_lead",
            "name": "Fuzz Sustain Mod (Big Muff / Wall)",
            "subtitle": "Parede densa de ganho e sustain estilo Gilmour/Stoner",
            "tone_type": "lead_sustain",
            "type_slot": 8,
            "gain": 84,
            "tone": 48,
            "default_ir": 4,
        },
        {
            "id": "thrash_scoop_metal",
            "name": "80s/90s Thrash Metal (Ataque Seco)",
            "subtitle": "Distorção agressiva e incisiva para palm-muting rápido",
            "tone_type": "high_gain",
            "type_slot": 7,
            "gain": 80,
            "tone": 62,
            "default_ir": 7,
        },
        {
            "id": "modern_metal",
            "name": "Modern High Gain Metal (5150 Mod)",
            "subtitle": "Alto ganho moderno com graves profundos e compressão",
            "tone_type": "high_gain",
            "type_slot": 9,
            "gain": 84,
            "tone": 54,
            "default_ir": 7,
        },
        {
            "id": "djent_tight_lead",
            "name": "Tight Modern Lead (Médios Focados)",
            "subtitle": "High gain articulado com ataque cirúrgico para solos técnicos",
            "tone_type": "high_gain",
            "type_slot": 9,
            "gain": 76,
            "tone": 64,
            "default_ir": 9,
        },
    ],
    "modulation": [
        {
            "id": "mod_off",
            "name": "Modulação Desligada",
            "subtitle": "Knob MOD no centro (12h)",
            "mod": 50,
            "effect": "off",
        },
        {
            "id": "ce2_chorus_subtle",
            "name": "Chorus Clássico Suave (CE-2 Style)",
            "subtitle": "Largura sutil para arpejos limpos e solos espaciais",
            "mod": 32,
            "effect": "chorus",
        },
        {
            "id": "chorus_80s_ballad",
            "name": "Chorus 80s Power Ballad",
            "subtitle": "Chorus encorpado clássico de baladas anos 80",
            "mod": 24,
            "effect": "chorus",
        },
        {
            "id": "coldwave_chorus",
            "name": "Chorus Profundo (Post-Punk / Coldwave)",
            "subtitle": "Modulação fria e marcante estilo Molchat Doma / Kino",
            "mod": 14,
            "effect": "chorus",
        },
        {
            "id": "shoegaze_detune_chorus",
            "name": "Chorus Extremo (Shoegaze / Dream Pop)",
            "subtitle": "Modulação quase vibrato para paredes sonoras",
            "mod": 5,
            "effect": "chorus",
        },
        {
            "id": "phase90_subtle",
            "name": "Phaser Script Logo Suave (Phase 90)",
            "subtitle": "Varredura sutil estilo Van Halen / rock clássico",
            "mod": 66,
            "effect": "phaser",
        },
        {
            "id": "phase90_funk",
            "name": "Phaser Rítmico (Funk / Reggae)",
            "subtitle": "Movimento médio bem definido em acordes",
            "mod": 74,
            "effect": "phaser",
        },
        {
            "id": "univibe_swirl_mod",
            "name": "Phaser Swirl (Textura Uni-Vibe)",
            "subtitle": "Ondulação quente inspirada em psicodelia anos 70",
            "mod": 82,
            "effect": "phaser",
        },
        {
            "id": "psych_phaser",
            "name": "Phaser Intenso Psicodélico",
            "subtitle": "Varredura profunda máxima (desliga Chorus automaticamente)",
            "mod": 94,
            "effect": "phaser",
        },
    ],
    "delay": [
        {
            "id": "delay_off",
            "name": "Delay Desligado",
            "subtitle": "MIX em 0% (7h)",
            "delay_time": 40,
            "delay_fb": 20,
            "delay_mix": 0,
        },
        {
            "id": "mxr_carbon_copy",
            "name": "MXR Carbon Copy (Analog Delay Quente)",
            "subtitle": "Repetições analógicas quentes e orgânicas sem complicação",
            "delay_time": 48,
            "delay_fb": 28,
            "delay_mix": 24,
        },
        {
            "id": "doubler_tight",
            "name": "Doubler / Thickener Curto",
            "subtitle": "Atraso curtíssimo para engrossar solos e bases",
            "delay_time": 16,
            "delay_fb": 8,
            "delay_mix": 26,
        },
        {
            "id": "slapback_vintage",
            "name": "Slapback Curto Vintage",
            "subtitle": "Eco único rápido estilo rockabilly / Van Halen / blues",
            "delay_time": 26,
            "delay_fb": 14,
            "delay_mix": 22,
        },
        {
            "id": "edge_dotted_delay",
            "name": "Delay Rítmico Pontuado (Post-Punk / U2)",
            "subtitle": "Repetições limpas e rítmicas para riffs melódicos",
            "delay_time": 44,
            "delay_fb": 34,
            "delay_mix": 30,
        },
        {
            "id": "solo_warm_delay",
            "name": "Lead Delay Quente",
            "subtitle": "Preenche frases de solo sem embolar notas rápidas",
            "delay_time": 52,
            "delay_fb": 30,
            "delay_mix": 24,
        },
        {
            "id": "analog_bucket_delay",
            "name": "Analog BBD Delay (Quente & Suave)",
            "subtitle": "Repetições discretas de fundo para baladas",
            "delay_time": 48,
            "delay_fb": 24,
            "delay_mix": 18,
        },
        {
            "id": "gilmour_tape_delay",
            "name": "Tape / Echorec Espacial",
            "subtitle": "Repetições amplas e cinematográficas estilo Pink Floyd",
            "delay_time": 62,
            "delay_fb": 42,
            "delay_mix": 36,
        },
        {
            "id": "ambient_long_delay",
            "name": "Ambient Long Delay",
            "subtitle": "Caudas longas e atmosféricas para passagens limpas",
            "delay_time": 74,
            "delay_fb": 52,
            "delay_mix": 42,
        },
        {
            "id": "shoegaze_wash_delay",
            "name": "Shoegaze Wash Delay",
            "subtitle": "Feedback alto para criar tapete contínuo",
            "delay_time": 68,
            "delay_fb": 64,
            "delay_mix": 48,
        },
    ],
    "reverb": [
        {
            "id": "reverb_off",
            "name": "Reverb Desligado",
            "subtitle": "Seco / direto (7h)",
            "reverb": 0,
        },
        {
            "id": "tight_booth",
            "name": "Studio Booth Mínimo",
            "subtitle": "Apenas um toque de ar para metal/riffs secos",
            "reverb": 14,
        },
        {
            "id": "studio_room",
            "name": "Studio Room Natural",
            "subtitle": "Espaço realista de sala pequena",
            "reverb": 24,
        },
        {
            "id": "spring_vintage",
            "name": "Spring Vintage (Blues / Surf)",
            "subtitle": "Ambiência clássica de amplificador combo",
            "reverb": 32,
        },
        {
            "id": "plate_rock",
            "name": "Classic Rock Plate",
            "subtitle": "Equilíbrio ideal para solos e bases de rock",
            "reverb": 38,
        },
        {
            "id": "tc_hall_of_fame_2",
            "name": "TC Electronic Hall of Fame 2 (TonePrint Hall)",
            "subtitle": "Reverb versátil e cristalino para palco, solos e bases",
            "reverb": 44,
        },
        {
            "id": "strymon_bigsky",
            "name": "Strymon BigSky (Cloud / Ambient Profundo)",
            "subtitle": "Reverb definitivo para ambiências profundas, worship, indie e post-rock",
            "reverb": 74,
        },
        {
            "id": "hall_arena",
            "name": "Arena Hall Amplo",
            "subtitle": "Cauda aberta para power ballads e solos épicos",
            "reverb": 48,
        },
        {
            "id": "coldwave_cathedral",
            "name": "Ambiência Profunda (Post-Punk)",
            "subtitle": "Reverb carregado e melancólico",
            "reverb": 64,
        },
        {
            "id": "ambient_infinite_wash",
            "name": "Ambient Wash Máximo (Shoegaze)",
            "subtitle": "Cauda máxima para drones e climas etéreos",
            "reverb": 82,
        },
    ],
}

# Rigs Modificados prontos em 1 clique para carregar e customizar na Pedaleira Custom
MODDED_RIG_PRESETS: List[Dict[str, Any]] = [
    {
        "id": "rig_top10_bd2_carbon",
        "name": "Boss BD-2 + MXR Carbon Copy + HOF 2",
        "selection": {
            "amp_drive": "boss_bd2_blues_driver",
            "modulation": "mod_off",
            "delay": "mxr_carbon_copy",
            "reverb": "tc_hall_of_fame_2",
            "ir_cab_slot": 6,
        },
    },
    {
        "id": "rig_top10_ocd_ts9",
        "name": "Fulltone OCD + Carbon Copy (Base/Solo)",
        "selection": {
            "amp_drive": "fulltone_ocd",
            "modulation": "mod_off",
            "delay": "mxr_carbon_copy",
            "reverb": "tc_hall_of_fame_2",
            "ir_cab_slot": 3,
        },
    },
    {
        "id": "rig_top10_ep_bigsky",
        "name": "Xotic EP Booster + Strymon BigSky (Worship/Indie)",
        "selection": {
            "amp_drive": "xotic_ep_booster",
            "modulation": "ce2_chorus_subtle",
            "delay": "mxr_carbon_copy",
            "reverb": "strymon_bigsky",
            "ir_cab_slot": 4,
        },
    },
    {
        "id": "rig_top10_rat2_hx",
        "name": "ProCo RAT 2 + HX Stomp Hybrid Rock",
        "selection": {
            "amp_drive": "proco_rat2",
            "modulation": "mod_off",
            "delay": "mxr_carbon_copy",
            "reverb": "tc_hall_of_fame_2",
            "ir_cab_slot": 5,
        },
    },
    {
        "id": "rig_brown_sound",
        "name": "Brown Sound 78 (Phaser + Slapback)",
        "selection": {
            "amp_drive": "hardrock_80s",
            "modulation": "phase90_subtle",
            "delay": "slapback_vintage",
            "reverb": "plate_rock",
            "ir_cab_slot": 3,
        },
    },
    {
        "id": "rig_slash_liquid",
        "name": "Slash Liquid Woman Tone",
        "selection": {
            "amp_drive": "slash_sustain",
            "modulation": "mod_off",
            "delay": "solo_warm_delay",
            "reverb": "hall_arena",
            "ir_cab_slot": 3,
        },
    },
    {
        "id": "rig_gilmour_wall",
        "name": "Gilmour Wall of Sustain",
        "selection": {
            "amp_drive": "bigmuff_fuzz_lead",
            "modulation": "ce2_chorus_subtle",
            "delay": "gilmour_tape_delay",
            "reverb": "hall_arena",
            "ir_cab_slot": 4,
        },
    },
    {
        "id": "rig_postpunk_coldwave",
        "name": "Post-Punk Coldwave (Molchat / Kino)",
        "selection": {
            "amp_drive": "jc120_clean",
            "modulation": "coldwave_chorus",
            "delay": "edge_dotted_delay",
            "reverb": "coldwave_cathedral",
            "ir_cab_slot": 2,
        },
    },
    {
        "id": "rig_shoegaze_wash",
        "name": "Shoegaze Dream Wash",
        "selection": {
            "amp_drive": "bigmuff_fuzz_lead",
            "modulation": "shoegaze_detune_chorus",
            "delay": "shoegaze_wash_delay",
            "reverb": "ambient_infinite_wash",
            "ir_cab_slot": 4,
        },
    },
    {
        "id": "rig_srv_texas",
        "name": "Texas Blues Crunch (TS808 Mod)",
        "selection": {
            "amp_drive": "tubescreamer_blues",
            "modulation": "mod_off",
            "delay": "slapback_vintage",
            "reverb": "spring_vintage",
            "ir_cab_slot": 6,
        },
    },
    {
        "id": "rig_grunge_rat",
        "name": "Grunge 90s (RAT + Chorus)",
        "selection": {
            "amp_drive": "rat_gritty_dist",
            "modulation": "ce2_chorus_subtle",
            "delay": "delay_off",
            "reverb": "studio_room",
            "ir_cab_slot": 5,
        },
    },
    {
        "id": "rig_thrash_tight",
        "name": "Thrash Metal 80s (Seco & Cortante)",
        "selection": {
            "amp_drive": "thrash_scoop_metal",
            "modulation": "mod_off",
            "delay": "delay_off",
            "reverb": "tight_booth",
            "ir_cab_slot": 7,
        },
    },
    {
        "id": "rig_djent_lead",
        "name": "Modern Tight Lead (High Gain)",
        "selection": {
            "amp_drive": "djent_tight_lead",
            "modulation": "mod_off",
            "delay": "doubler_tight",
            "reverb": "studio_room",
            "ir_cab_slot": 9,
        },
    },
    {
        "id": "rig_80s_ballad_clean",
        "name": "80s Clean Ballad (Chorus + Hall)",
        "selection": {
            "amp_drive": "fender_sparkle",
            "modulation": "chorus_80s_ballad",
            "delay": "analog_bucket_delay",
            "reverb": "hall_arena",
            "ir_cab_slot": 4,
        },
    },
]




# Catálogo de Modelos de Guitarra com captador padrão para seleção rápida e compensação automática
GUITAR_PRESETS: List[Dict[str, str]] = [
    {"id": "les_paul", "name": "Gibson / Epiphone Les Paul", "pickup_type": "humbucker", "default_position": "neck"},
    {"id": "strat_sss", "name": "Fender Stratocaster (SSS)", "pickup_type": "single_coil", "default_position": "bridge"},
    {"id": "strat_hss", "name": "Stratocaster HSS (Superstrat)", "pickup_type": "humbucker", "default_position": "bridge"},
    {"id": "telecaster", "name": "Fender Telecaster", "pickup_type": "single_coil", "default_position": "bridge"},
    {"id": "ibanez_rg", "name": "Ibanez RG / Jackson (High Output)", "pickup_type": "humbucker", "default_position": "bridge"},
    {"id": "esp_emg", "name": "ESP / Schecter (EMG Ativo)", "pickup_type": "active_humbucker", "default_position": "bridge"},
    {"id": "gibson_sg", "name": "Gibson SG", "pickup_type": "humbucker", "default_position": "bridge"},
    {"id": "p90_special", "name": "Les Paul Special / Casino (P90)", "pickup_type": "p90", "default_position": "bridge"},
    {"id": "es335", "name": "Semi-Acústica ES-335", "pickup_type": "humbucker", "default_position": "neck"},
]

# Pedaleiras Extras: perfis inspirados em multi-efeitos e pedalboards clássicos traduzidos para o hardware real da Cube Baby
EXTRA_PEDALBOARD_PROFILES: List[Dict[str, Any]] = [
    {
        "id": "boss_gt1_me80",
        "name": "Estilo Boss GT-1 / ME-80 (Blues & Rock Versátil)",
        "description": "Clean/Overdrive dinâmico com Chorus CE-2 suave e Plate equilibrado.",
        "selection": {"amp_drive": "tubescreamer_blues", "modulation": "ce2_chorus_subtle", "delay": "solo_warm_delay", "reverb": "plate_rock", "ir_cab_slot": 6},
    },
    {
        "id": "zoom_g1x_four",
        "name": "Estilo Zoom G1X Four (Classic Rock Britânico)",
        "description": "Crunch Plexi/JCM800 com Tape Delay e 4x12 Marshall 1960AV.",
        "selection": {"amp_drive": "marshall_crunch", "modulation": "mod_off", "delay": "gilmour_tape_delay", "reverb": "plate_rock", "ir_cab_slot": 3},
    },
    {
        "id": "line6_helix_modern",
        "name": "Estilo Line 6 Helix / POD Go (Modern High Gain)",
        "description": "Lead moderno focado com Doubler curto e 4x12 Diezel V30 SM57.",
        "selection": {"amp_drive": "djent_tight_lead", "modulation": "mod_off", "delay": "doubler_tight", "reverb": "studio_room", "ir_cab_slot": 9},
    },
    {
        "id": "analog_70s_80s",
        "name": "Pedalboard Analógico 70s/80s (Marshall + Phase 90)",
        "description": "Hard Rock clássico com Phaser Script Logo e Slapback vintage.",
        "selection": {"amp_drive": "hardrock_80s", "modulation": "phase90_subtle", "delay": "slapback_vintage", "reverb": "hall_arena", "ir_cab_slot": 3},
    },
    {
        "id": "postpunk_shoegaze_board",
        "name": "Pedalboard Post-Punk / Coldwave (JC-120 + Chorus)",
        "description": "Limpo frio com Chorus profundo, Delay pontuado e Reverb Cathedral.",
        "selection": {"amp_drive": "jc120_clean", "modulation": "coldwave_chorus", "delay": "edge_dotted_delay", "reverb": "coldwave_cathedral", "ir_cab_slot": 2},
    },
    {
        "id": "metal_5150_rig",
        "name": "Pedalboard Metal Pesado (5150 + Mesa Oversized 4x12)",
        "description": "High gain seco com graves firmes para riffs e palm-muting.",
        "selection": {"amp_drive": "modern_metal", "modulation": "mod_off", "delay": "delay_off", "reverb": "tight_booth", "ir_cab_slot": 7},
    },
]


def get_pedalboard_catalog() -> Dict[str, Any]:
    """Retorna todos os blocos de pedaleira modificados, rigs 1-clique e os 9 IR Cabs reais."""
    return {
        "blocks": PEDALBOARD_BLOCKS,
        "modded_rigs": MODDED_RIG_PRESETS,
        "extra_pedalboards": EXTRA_PEDALBOARD_PROFILES,
        "guitar_presets": GUITAR_PRESETS,
        "preamps": list(PREAMP_MODELS.values()),
        "ir_cabs": list(IR_CAB_MODELS.values()),
        "hardware_note": (
            "Cada pedal ou rig modificado escolhido aqui é compilado diretamente para os 10 controles físicos reais da Cube Baby. "
            "Chorus e Phaser são mutuamente exclusivos no knob MOD."
        ),
    }


def _find_block(category: str, block_id: str) -> Dict[str, Any]:
    items = PEDALBOARD_BLOCKS[category]
    for item in items:
        if item["id"] == block_id:
            return item
    return items[0]


def compile_custom_pedalboard(
    selection: Dict[str, Any],
    fine_tune: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Compila uma combinação de pedais escolhidos pelo usuário em um CubeBabyPatch validado."""
    amp = _find_block("amp_drive", str(selection.get("amp_drive") or "marshall_crunch"))
    mod = _find_block("modulation", str(selection.get("modulation") or "mod_off"))
    dly = _find_block("delay", str(selection.get("delay") or "delay_off"))
    rev = _find_block("reverb", str(selection.get("reverb") or "plate_rock"))

    ir_slot = clamp_int(selection.get("ir_cab_slot") or amp.get("default_ir", 3), 1, 9, 3)
    override_amp = selection.get("preamp_slot_override")
    chosen_type_slot = clamp_int(override_amp, 1, 9, amp["type_slot"]) if override_amp not in (None, "", 0) else amp["type_slot"]
    ft = fine_tune or {}

    gain_delta = clamp_int(ft.get("gain_offset", 0), -40, 40, 0)
    tone_delta = clamp_int(ft.get("tone_offset", 0), -40, 40, 0)
    ambience_delta = clamp_int(ft.get("ambience_offset", 0), -30, 30, 0)
    volume = clamp_int(ft.get("volume", 72), 0, 100, 72)

    final_delay_mix = clamp_int(dly["delay_mix"] + (ambience_delta if dly["delay_mix"] > 0 else 0), 0, 100, 0)
    final_reverb = clamp_int(rev["reverb"] + (ambience_delta if rev["reverb"] > 0 else 0), 0, 100, 0)

    patch = CubeBabyPatch(
        type_slot=chosen_type_slot,
        gain=clamp_int(amp["gain"] + gain_delta, 0, 100, amp["gain"]),
        tone=clamp_int(amp["tone"] + tone_delta, 0, 100, amp["tone"]),
        mod=mod["mod"],
        delay_time=dly["delay_time"],
        delay_fb=dly["delay_fb"],
        delay_mix=final_delay_mix,
        reverb=final_reverb,
        ir_cab_slot=ir_slot,
        volume=volume,
        footswitch_c_preamp=True,
        footswitch_b_mod_delay=(mod["effect"] != "off" or final_delay_mix > 0),
        footswitch_a_reverb_ir=(final_reverb > 0 or ir_slot > 1),
    ).validate()

    preamp_name = PREAMP_MODELS[patch.type_slot]["name"]
    ir_name = IR_CAB_MODELS[patch.ir_cab_slot]["name"]

    return {
        "tone_type": amp["tone_type"],
        "selection": {
            "amp_drive": amp["id"],
            "modulation": mod["id"],
            "delay": dly["id"],
            "reverb": rev["id"],
            "ir_cab_slot": ir_slot,
        },
        "summary": f"{amp['name']} + {mod['name']} + {dly['name']} + {rev['name']} → {ir_name}",
        "hardware_mapping_notes": [
            f"Amp/Drive → TYPE Slot {patch.type_slot} ({preamp_name}), GAIN {patch.gain}%, TONE {patch.tone}%",
            f"Modulação → MOD {patch.mod}% ({mod['name']})",
            f"Delay → TIME {patch.delay_time}%, FB {patch.delay_fb}%, MIX {patch.delay_mix}%",
            f"Reverb + Gabinete → REVERB {patch.reverb}%, IR CAB Slot {patch.ir_cab_slot} ({ir_name})",
        ],
        "patch": patch.to_dict(),
        "physical_instructions": patch.generate_physical_instructions(target_slot="A"),
    }
