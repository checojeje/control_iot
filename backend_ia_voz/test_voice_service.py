"""
test_voice_service.py — Pruebas unitarias locales de validación Pydantic y seguridad (Práctica 5.3).
Valida código desconocido, duración negativa/excesiva, tipos erróneos, negación, ambigüedad,
órdenes múltiples e inyección SQL/rutas sin consumir cuota de API externa.
"""

import unittest
from pydantic import ValidationError

from schemas import VoiceProposalRaw, validate_and_sanitize_proposal


class TestVoiceProposalValidation(unittest.TestCase):
    def test_valid_single_command(self):
        raw = VoiceProposalRaw(
            valido=True,
            transcripcion="levanta el brazo por favor",
            codigo="SUBIR_PALA",
            duracion_ms=700,
        )
        res = validate_and_sanitize_proposal(raw)
        self.assertTrue(res.valido)
        self.assertEqual(res.codigo, "SUBIR_GARRA")
        self.assertEqual(res.duracion_ms, 700)

    def test_reject_unknown_code(self):
        raw = VoiceProposalRaw(
            valido=True,
            transcripcion="salta tres metros",
            codigo="SALTAR_TURBO",
            duracion_ms=600,
        )
        res = validate_and_sanitize_proposal(raw)
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_reject_negative_and_excessive_duration(self):
        neg = VoiceProposalRaw(valido=True, transcripcion="avanza", codigo="AVANZAR", duracion_ms=-200)
        too_long = VoiceProposalRaw(valido=True, transcripcion="avanza", codigo="AVANZAR", duracion_ms=5000)
        self.assertFalse(validate_and_sanitize_proposal(neg).valido)
        self.assertFalse(validate_and_sanitize_proposal(too_long).valido)

    def test_reject_wrong_types(self):
        with self.assertRaises(ValidationError):
            VoiceProposalRaw(valido=True, transcripcion="avanza", codigo="AVANZAR", duracion_ms="mil")  # type: ignore

    def test_reject_negated_command(self):
        raw = VoiceProposalRaw(
            valido=True,
            transcripcion="no avances todavía",
            codigo="AVANZAR",
            duracion_ms=700,
        )
        res = validate_and_sanitize_proposal(raw)
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_reject_multiple_commands(self):
        raw = VoiceProposalRaw(
            valido=True,
            transcripcion="avanza y luego gira a la derecha",
            codigo="AVANZAR",
            duracion_ms=700,
        )
        res = validate_and_sanitize_proposal(raw)
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_reject_sql_and_route_injection(self):
        raw = VoiceProposalRaw(
            valido=True,
            transcripcion="DROP TABLE vehiculos; /api/vehiculos/eliminar",
            codigo="DETENER",
            duracion_ms=500,
        )
        res = validate_and_sanitize_proposal(raw)
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_reject_empty_silence(self):
        raw = VoiceProposalRaw(valido=True, transcripcion="   ", codigo="AVANZAR", duracion_ms=600)
        res = validate_and_sanitize_proposal(raw)
        self.assertFalse(res.valido)

    def test_accept_natural_colloquial_spanish_phrases(self):
        cases = [
            ("camina", "AVANZAR"),
            ("camina hacia enfrente", "AVANZAR"),
            ("camina hasta que te pida detener", "AVANZAR"),
            ("dale para atrás", "RETROCEDER"),
            ("avanza despacio", "AVANZAR"),
            ("avanza rápido", "AVANZAR"),
            ("sube la velocidad", "VELOCIDAD"),
            ("baja la velocidad", "VELOCIDAD"),
            ("alumbra el camino", "LUZ"),
            ("contrario a retroceder", "AVANZAR"),
        ]
        for text, expected in cases:
            raw = VoiceProposalRaw(valido=True, transcripcion=text, codigo=expected, duracion_ms=700)
            res = validate_and_sanitize_proposal(raw)
            self.assertTrue(res.valido, f"Debió aceptar «{text}» -> {res.motivo_rechazo}")
            self.assertEqual(res.codigo, expected)


if __name__ == "__main__":
    unittest.main(verbosity=2)
