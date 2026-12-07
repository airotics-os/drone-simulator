import { MutableRefObject } from "react";
import { Math, Ellipsoid, Cartesian3, Viewer } from "cesium";
export function syncMiniMapCamera(
  mainViewerRef: MutableRefObject<Viewer | null>,
  miniViewerRef: MutableRefObject<Viewer | null>,
) {
  if (
    !mainViewerRef.current ||
    mainViewerRef.current.isDestroyed() ||
    !mainViewerRef.current.scene
  )
    return;

  mainViewerRef.current.scene.postRender.addEventListener(() => {
    if (
      !miniViewerRef.current ||
      miniViewerRef.current.isDestroyed() ||
      !miniViewerRef.current.camera ||
      !mainViewerRef.current ||
      mainViewerRef.current.isDestroyed()
    )
      return;
    const view3D = mainViewerRef.current;
    if (!view3D.canvas || !view3D.scene || !view3D.scene.camera) return;
    const camera = view3D.scene.camera;

    // Get the cartographic position of the main camera
    const carto = Ellipsoid.WGS84.cartesianToCartographic(camera.position);
    // Get terrain height at that location (if available)
    // let height = 0; // Commented out unused variable
    if (
      miniViewerRef.current &&
      !miniViewerRef.current.isDestroyed() &&
      miniViewerRef.current.scene &&
      miniViewerRef.current.scene.globe
    ) {
      // height = miniViewerRef.current.scene.globe.getHeight(carto) || 0; // Commented out unused variable
    }
    // Set mini map camera 100m above terrain
    if (
      miniViewerRef.current &&
      !miniViewerRef.current.isDestroyed() &&
      miniViewerRef.current.scene
    ) {
      miniViewerRef.current.scene.camera.setView({
        destination: Cartesian3.fromRadians(
          carto.longitude,
          carto.latitude,
          200,
        ),
        orientation: {
          heading: camera.heading,
          pitch: Math.toRadians(-45.0), // 45 degree angle from the screen
          roll: camera.roll,
        },
      });
    }
  });
}
