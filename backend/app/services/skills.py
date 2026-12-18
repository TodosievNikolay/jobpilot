"""Skill catalog: canonical names, aliases and detection in free text."""

import re
from functools import lru_cache

# canonical name -> aliases (matched case-insensitively as whole words)
CATALOG: dict[str, tuple[str, ...]] = {
    # languages
    "Python": ("python",),
    "JavaScript": ("javascript", "js", "ecmascript"),
    "TypeScript": ("typescript",),
    "Java": ("java",),
    "C#": ("c#",),
    ".NET": (".net", "dotnet"),
    "Go": ("golang",),
    "PHP": ("php",),
    "Rust": ("rust",),
    # python web
    "FastAPI": ("fastapi",),
    "Django": ("django", "drf", "django rest framework"),
    "Flask": ("flask",),
    "SQLAlchemy": ("sqlalchemy",),
    "Celery": ("celery",),
    "Asyncio": (
        "asyncio",
        "asynchronous programming",
        "async programming",
        "async/await",
        "asynchronous python",
    ),
    "Pytest": ("pytest",),
    # api
    "REST API": ("rest api", "restful", "rest/http"),
    "GraphQL": ("graphql",),
    "HTTP": ("http",),
    # data
    "SQL": ("sql",),
    "PostgreSQL": ("postgresql", "postgres"),
    "MySQL": ("mysql", "mariadb"),
    "MongoDB": ("mongodb", "mongo"),
    "Redis": ("redis",),
    "Elasticsearch": ("elasticsearch", "opensearch"),
    "Kafka": ("kafka",),
    "RabbitMQ": ("rabbitmq",),
    # frontend
    "HTML": ("html", "html5"),
    "CSS": ("css", "css3"),
    "React": ("react", "react.js", "reactjs"),
    "Vue": ("vue", "vue.js", "vuejs"),
    "Angular": ("angular",),
    "Node.js": ("node.js", "nodejs"),
    # devops
    "Docker": ("docker", "docker compose"),
    "Kubernetes": ("kubernetes", "k8s"),
    "Git": ("git", "github", "gitlab", "bitbucket"),
    "CI/CD": (
        "ci/cd",
        "ci-cd",
        "cicd",
        "continuous integration",
        "github actions",
        "gitlab ci",
        "jenkins",
    ),
    "Linux": ("linux",),
    "Terraform": ("terraform",),
    "Nginx": ("nginx",),
    # cloud
    "AWS": ("aws", "amazon web services"),
    "Azure": ("azure",),
    "GCP": ("gcp", "google cloud"),
    # practices
    "Unit testing": ("unit test", "unit testing", "unit-testing", "tdd"),
    "OOP": ("oop", "object-oriented programming", "object oriented programming"),
    "Microservices": ("microservice", "microservices"),
    "Agile": ("agile", "scrum"),
    # ai
    "LLM APIs": ("llm", "llms", "ai api", "openai", "anthropic", "large language model"),
}


NO_PLURAL = {"http"}  # "http" + "s" is the protocol, not a plural


def _alias_regex(alias: str) -> str:
    pattern = re.escape(alias)
    if alias[-1].isalpha() and alias not in NO_PLURAL:
        pattern += "s?"  # tolerate plurals: "unit tests", "REST APIs"
    return pattern


@lru_cache
def _patterns() -> dict[str, re.Pattern[str]]:
    # Not glued to other word characters, and not the scheme of a URL ("http://...").
    return {
        name: re.compile(
            r"(?<![\w+#.])(?:" + "|".join(_alias_regex(a) for a in aliases) + r")(?![\w+#]|://)",
            re.IGNORECASE,
        )
        for name, aliases in CATALOG.items()
    }


@lru_cache
def _alias_to_canonical() -> dict[str, str]:
    mapping: dict[str, str] = {}
    for name, aliases in CATALOG.items():
        mapping[name.casefold()] = name
        for alias in aliases:
            mapping[alias.casefold()] = name
    return mapping


def find_skills(text: str) -> list[str]:
    """Canonical skill names found in `text`, in order of first appearance."""
    hits: list[tuple[int, str]] = []
    for name, pattern in _patterns().items():
        match = pattern.search(text)
        if match:
            hits.append((match.start(), name))
    return [name for _, name in sorted(hits)]


def normalize_skill(raw: str) -> str:
    """Map an alias to its canonical name; unknown skills are kept as typed."""
    cleaned = " ".join(raw.split())
    return _alias_to_canonical().get(cleaned.casefold(), cleaned)


def skill_key(raw: str) -> str:
    """Case-insensitive identity of a skill, used to compare profile and vacancy skills."""
    return normalize_skill(raw).casefold()


def normalize_list(skills: list[str]) -> list[str]:
    """Normalise names, drop blanks and duplicates, keep order."""
    seen: set[str] = set()
    result: list[str] = []
    for raw in skills:
        name = normalize_skill(raw)
        if name and name.casefold() not in seen:
            seen.add(name.casefold())
            result.append(name)
    return result
