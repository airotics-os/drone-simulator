import { MutableRefObject } from "react";
import * as Cesium from "cesium";
export function syncMiniMapCamera(
  mainViewerRef: MutableRefObject<Cesium.Viewer | null>,
  miniViewerRef: MutableRefObject<Cesium.Viewer | null>
) {
  mainViewerRef.current!.scene.postRender.addEventListener(() => {
    if (
      !miniViewerRef.current ||
      !miniViewerRef.current.camera ||
      !mainViewerRef.current
    )
      return;
    const view3D = mainViewerRef.current;
    if (!view3D.canvas || !view3D.scene || !view3D.scene.camera) return;
    const camera = view3D.scene.camera;

    miniViewerRef.current!.scene.camera.setView({
      destination: Cesium.Cartesian3.fromElements(
        camera.position.x,
        camera.position.y,
        camera.position.z - 100 // add 100m zoom in for mini map
      ),
      orientation: {
        heading: camera.heading,
        pitch: Cesium.Math.toRadians(-10),
        roll: camera.roll,
      },
    });
  });
}
