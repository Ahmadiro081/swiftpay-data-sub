export function getProfileAvatarSource(gender?: 'male' | 'female' | string | null) {
  if (typeof gender === 'string' && gender.trim().toLowerCase() === 'female') {
    return require('../../assets/brand/avatar-female.png');
  }
  return require('../../assets/brand/avatar-male.png');
}
