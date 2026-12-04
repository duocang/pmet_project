from pydantic import BaseModel, ConfigDict


class ResponseModel(BaseModel):
    """Base for response bodies that always carry every declared key.

    Marking defaults as required in the serialisation schema keeps the
    generated TypeScript honest: the key is present, possibly null.
    Bodies that omit keys subclass plain ``BaseModel`` instead.
    """

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
