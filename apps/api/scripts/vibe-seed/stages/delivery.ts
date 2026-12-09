import { seedDeliveryPoints } from "../domain/delivery-points";
import type { VibeSeedStage } from "../stage";

export const STAGES: readonly VibeSeedStage[] = [
  {
    name: "delivery-points",
    models: ["DeliveryPoint"],
    run: seedDeliveryPoints,
  },
];
