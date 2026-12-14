// The humanoid profile every character is put on (docs/decisions.md, "Characters share one skeleton"): VRM's 22 body
// bones, named as VRoid names them, standing in a T-pose facing +Z with Y up.
export const PROFILE = "tibum-humanoid-22";

/** The profile's bones and the names they get. */
export const BONES = {
  hips: "J_Bip_C_Hips",
  spine: "J_Bip_C_Spine",
  chest: "J_Bip_C_Chest",
  upperChest: "J_Bip_C_UpperChest",
  neck: "J_Bip_C_Neck",
  head: "J_Bip_C_Head",
  leftShoulder: "J_Bip_L_Shoulder",
  leftUpperArm: "J_Bip_L_UpperArm",
  leftLowerArm: "J_Bip_L_LowerArm",
  leftHand: "J_Bip_L_Hand",
  rightShoulder: "J_Bip_R_Shoulder",
  rightUpperArm: "J_Bip_R_UpperArm",
  rightLowerArm: "J_Bip_R_LowerArm",
  rightHand: "J_Bip_R_Hand",
  leftUpperLeg: "J_Bip_L_UpperLeg",
  leftLowerLeg: "J_Bip_L_LowerLeg",
  leftFoot: "J_Bip_L_Foot",
  leftToes: "J_Bip_L_ToeBase",
  rightUpperLeg: "J_Bip_R_UpperLeg",
  rightLowerLeg: "J_Bip_R_LowerLeg",
  rightFoot: "J_Bip_R_Foot",
  rightToes: "J_Bip_R_ToeBase",
} as const;
export type Bone = keyof typeof BONES;
/** Each bone's parent in the profile. */
export const PARENT: Record<Bone, Bone | undefined> = {
  hips: undefined,
  spine: "hips",
  chest: "spine",
  upperChest: "chest",
  neck: "upperChest",
  head: "neck",
  leftShoulder: "upperChest",
  leftUpperArm: "leftShoulder",
  leftLowerArm: "leftUpperArm",
  leftHand: "leftLowerArm",
  rightShoulder: "upperChest",
  rightUpperArm: "rightShoulder",
  rightLowerArm: "rightUpperArm",
  rightHand: "rightLowerArm",
  leftUpperLeg: "hips",
  leftLowerLeg: "leftUpperLeg",
  leftFoot: "leftLowerLeg",
  leftToes: "leftFoot",
  rightUpperLeg: "hips",
  rightLowerLeg: "rightUpperLeg",
  rightFoot: "rightLowerLeg",
  rightToes: "rightFoot",
};
