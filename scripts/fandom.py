"""Fields used by site-specific character enrichment."""

from typing import TypedDict


class CharacterData(TypedDict):
    name: str
    element: str
    imageUrl: str
    rarity: int
    weaponType: str
    region: str
    releaseDate: str
