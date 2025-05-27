import { Cartesian3 } from "cesium";

/**
 * Checks for collisions between all drones flying on the map.
 * Calls onCollision if two drones are within 0.5m of each other.
 */
export function checkCollisions(entities: any[], onCollision: (droneA: any, droneB: any) => void) {
  const drones = entities.filter((entity) => entity.id?.startsWith("drone-"));
  for (let i = 0; i < drones.length; i++) {
    for (let j = i + 1; j < drones.length; j++) {
      const droneA = drones[i];
      const droneB = drones[j];
      if (
        droneA.position &&
        droneB.position &&
        droneA.position.getValue &&
        droneB.position.getValue &&
        droneA.position.getValue() &&
        droneB.position.getValue()
      ) {
        const distance = Cartesian3.distance(
          droneA.position.getValue(),
          droneB.position.getValue()
        );
        if (distance < 0.5) {
          onCollision(droneA, droneB);
        }
      }
    }
  }
}
