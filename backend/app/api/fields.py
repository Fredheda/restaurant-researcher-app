from typing import Annotated

from pydantic import StringConstraints

PlaceId = Annotated[str, StringConstraints(min_length=1, max_length=300)]
