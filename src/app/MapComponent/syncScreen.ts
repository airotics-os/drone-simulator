import { MutableRefObject } from "react";
import { Math, Ellipsoid, Cartesian3, Viewer } from "cesium";
export function syncMiniMapCamera(
  mainViewerRef: MutableRefObject<Viewer | null>,
  miniViewerRef: MutableRefObject<Viewer | null>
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

    // Get the cartographic position of the main camera
    const carto = Ellipsoid.WGS84.cartesianToCartographic(camera.position);
    // Get terrain height at that location (if available)
    let height = 0;
    if (
      miniViewerRef.current &&
      miniViewerRef.current.scene &&
      miniViewerRef.current.scene.globe
    ) {
      height = miniViewerRef.current.scene.globe.getHeight(carto) || 0;
    }
    // Set mini map camera 100m above terrain
    miniViewerRef.current!.scene.camera.setView({
      destination: Cartesian3.fromRadians(
        carto.longitude,
        carto.latitude,
        height + 50
      ),
      orientation: {
        heading: Math.toRadians(175.0),
        pitch: Math.toRadians(10),
        roll: camera.roll,
      },
    });
  });
}
