import { MutableRefObject } from "react";

export function syncMiniMapCamera(mainViewerRef: MutableRefObject<any>, miniViewerRef: MutableRefObject<any>, Cesium: any) {
  let lastCameraState: any = null;
  mainViewerRef.current!.scene.postRender.addEventListener(() => {
    if (!miniViewerRef.current || !miniViewerRef.current.camera || !mainViewerRef.current) return;
    const view3D = mainViewerRef.current;
    const view2D = miniViewerRef.current;
    if (!view3D.canvas || !view3D.scene || !view3D.scene.camera) return;
    const camera = view3D.scene.camera;
    // Only update if camera has changed
    const cameraState = {
      position: camera.positionWC.clone(),
      heading: camera.heading,
      pitch: camera.pitch,
      roll: camera.roll,
    };
    if (
      lastCameraState &&
      lastCameraState.heading === cameraState.heading &&
      lastCameraState.pitch === cameraState.pitch &&
      lastCameraState.roll === cameraState.roll &&
      Cesium.Cartesian3.equals(lastCameraState.position, cameraState.position)
    ) {
      return;
    }
    lastCameraState = cameraState;
    // Center of the main view
    const viewCenter = new Cesium.Cartesian2(
      Math.floor(view3D.canvas.clientWidth / 8),
      Math.floor(view3D.canvas.clientHeight / 8)
    );
    let worldPosition = Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 0); // fallback: Tokyo
    const newWorldPosition = camera.pickEllipsoid(viewCenter);
    if (Cesium.defined(newWorldPosition)) {
      worldPosition = newWorldPosition;
    }
    const distance = Cesium.Cartesian3.distance(
      worldPosition,
      camera.positionWC
    );
    view2D.scene.camera.lookAt(
      worldPosition,
      new Cesium.Cartesian3(0.0, 0.0, distance)
    );
    view2D.scene.camera.setView({
      orientation: {
        heading: camera.heading,
        pitch: Cesium.Math.toRadians(-10),
        roll: camera.roll,
      },
    });
  });
}
