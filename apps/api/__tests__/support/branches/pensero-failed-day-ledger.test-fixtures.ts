type FailedDayProbeArgs = {
  where: {
    organizationId: string;
    lastSuccessAt: null;
    day?: { gte?: Date; lte?: Date };
  };
};

export function failedPenseroDayFindFirst(
  organizationId: string,
  failedDay: Date
) {
  return ({ where }: FailedDayProbeArgs) => {
    const matches =
      where.organizationId === organizationId &&
      where.lastSuccessAt === null &&
      !(where.day?.gte && failedDay < where.day.gte) &&
      !(where.day?.lte && failedDay > where.day.lte);
    return Promise.resolve(matches ? { id: "failed-day" } : null);
  };
}
