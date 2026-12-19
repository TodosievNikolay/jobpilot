"""Offline skill extractor: no API key, no network, deterministic.

It reads the posting section by section ("Requirements", "Nice to have", ...) so that
skills listed as optional are not counted as mandatory.
"""

import re

from app.schemas.analysis import ExtractionKind, Seniority, SkillExtraction
from app.services.skills import find_skills

_BULLET = re.compile(r"^\s*(?:[*\-•–—·▪]|\d+[.)])\s+")
_SENTENCE_SPLIT = re.compile(r"(?<=[.;!?])\s+")

_NICE_HEADER = re.compile(
    r"nice[\s-]*to[\s-]*have|preferred|bonus|desirable|will be a plus|would be a plus"
    r"|буде плюсом|будет плюсом|бонус|бажано|желательно|плюсом",
    re.IGNORECASE,
)
_DUTIES_HEADER = re.compile(
    r"what you.?ll do|responsibilities|your role|day[\s-]to[\s-]day"
    r"|обов.язки|обязанности|чим (?:ти )?займатися|что (?:делать|предстоит)",
    re.IGNORECASE,
)
_REQUIRED_HEADER = re.compile(
    r"requirements|what we.?re looking for|what we are looking for|must[\s-]*have"
    r"|qualifications|about you|вимоги|требования|ми шукаємо|мы ищем|очікуємо|ожидаем",
    re.IGNORECASE,
)
# A skill mentioned in a sentence that says it is optional
_INLINE_NICE = re.compile(
    r"nice[\s-]*to[\s-]*have|(?:would be |is |as )?a plus\b|bonus"
    r"|буде плюсом|будет плюсом|бажано",
    re.IGNORECASE,
)

_YEARS = re.compile(
    r"(?<![\d.])(\d{1,2})(?:\s*[-–—]\s*\d{1,2})?\s*\+?\s*(?:years?|yrs?|років|роки|рік|лет|года|год)\b",
    re.IGNORECASE,
)

_SENIORITY_PATTERNS: tuple[tuple[Seniority, re.Pattern[str]], ...] = (
    (
        "lead",
        re.compile(r"\b(?:team|tech(?:nical)?)\s+lead\b|\bprincipal\b|\bstaff\s+engineer\b", re.I),
    ),
    ("senior", re.compile(r"\bsenior\b|\bsr\.\s|сеніор|сеньор|сениор", re.I)),
    ("middle", re.compile(r"\bmiddle\b|\bmid[\s-]level\b|\bintermediate\b|мідл|мидл", re.I)),
    ("junior", re.compile(r"\bjunior\b|\bentry[\s-]level\b|\bgraduate\b|джуніор|джуниор", re.I)),
    ("intern", re.compile(r"\bintern(?:ship)?\b|стажер|стажист", re.I)),
)
_HEAD_CHARS = 200  # the title area: "Senior Python Developer ..."


def _header_kind(line: str) -> str | None:
    """'nice' or 'required' if `line` is a section header, otherwise None."""
    if len(line) > 60 or _BULLET.match(line) or line.endswith("."):
        return None
    if _NICE_HEADER.search(line):
        return "nice"
    if _DUTIES_HEADER.search(line) or _REQUIRED_HEADER.search(line):
        return "required"
    return None


def detect_years(text: str) -> int | None:
    match = _YEARS.search(text)
    if not match:
        return None
    years = int(match.group(1))
    return years if years <= 40 else None


def detect_seniority(text: str, min_years: int | None) -> Seniority:
    head = text[:_HEAD_CHARS]
    for level, pattern in _SENIORITY_PATTERNS:
        if pattern.search(head):
            return level
    if min_years is not None:
        if min_years <= 2:
            return "junior"
        if min_years <= 4:
            return "middle"
        return "senior"
    for level, pattern in _SENIORITY_PATTERNS:
        if pattern.search(text):
            return level
    return "unknown"


def _summary(seniority: Seniority, years: int | None, required: list[str], nice: list[str]) -> str:
    if not required and not nice:
        return "No known technologies were detected in this description."
    level = f"{seniority.capitalize()}-level role" if seniority != "unknown" else "Role"
    parts = [f"{level}. Core stack: {', '.join(required[:6]) or 'not specified'}."]
    if years:
        parts.append(f"{years}+ years of experience expected.")
    if nice:
        parts.append(f"Nice to have: {', '.join(nice[:4])}.")
    return " ".join(parts)


def extract_skills(text: str) -> SkillExtraction:
    required: dict[str, None] = {}
    nice: dict[str, None] = {}
    section = "required"

    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        header = _header_kind(line)
        if header:
            section = header
        for sentence in _SENTENCE_SPLIT.split(line):
            is_nice = section == "nice" or bool(_INLINE_NICE.search(sentence))
            target = nice if is_nice else required
            for skill in find_skills(sentence):
                target.setdefault(skill)

    required_skills = list(required)
    nice_skills = [s for s in nice if s not in required]  # mandatory wins over optional
    years = detect_years(text)
    seniority = detect_seniority(text, years)
    return SkillExtraction(
        required_skills=required_skills,
        nice_to_have_skills=nice_skills,
        seniority=seniority,
        min_years_experience=years,
        summary=_summary(seniority, years, required_skills, nice_skills),
        provider="heuristic",
    )


class HeuristicExtractor:
    name = "heuristic"

    async def extract(self, text: str, kind: ExtractionKind = "vacancy") -> SkillExtraction:
        # The keyword catalog works the same on a resume; the caller merges both lists.
        return extract_skills(text)
