import { useEffect, useState } from "react";
import { Modal, Input, Button } from "antd";

export function StationNameModal({
  open,
  onOk,
  onCancel,
}: {
  open: boolean;
  onOk: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  return (
    <Modal
      title="Add Station"
      open={open}
      onOk={() => onOk(name)}
      onCancel={onCancel}
      okText="Add"
      cancelText="Cancel"
    >
      <Input
        placeholder="Enter station name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus
      />
    </Modal>
  );
}
