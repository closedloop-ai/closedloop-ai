export class EntityNotFoundError extends Error {
  constructor(entityType: string, entityId: string) {
    super(`${entityType} with id "${entityId}" not found.`);
    this.name = "EntityNotFoundError";
  }
}

export class FieldNotFoundError extends Error {
  constructor(fieldId: string) {
    super(`Custom field with id "${fieldId}" not found.`);
    this.name = "FieldNotFoundError";
  }
}
