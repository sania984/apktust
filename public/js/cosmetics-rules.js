// Shared, server-validated cosmetic selections. All items are free.
export const COSMETICS = [
  ['elfhat','Headphones','ears',.34], ['ushanka','Ushanka','hat',.34],
  ['basicbeanie','Beanie','hat',.32], ['tophat','Top hat','hat',.31],
  ['baseballcap','Baseball cap','hat',.34], ['flowercrown','Flower crown','hat',.34],
  ['roundsunglasses','Round sunglasses','glasses',.23], ['boxyglasses','Square glasses','glasses',.23],
  ['bowtie','Bow tie','neck',.19], ['neckscarf','Neck scarf','neck',.29],
  ['WITCH_HAT','Witch hat','hat',.37], ['PARTY_HAT','Party hat','hat',.24],
  ['cloche','Cloche hat','hat',.34]
].map(([id,name,kind,width])=>({id,name,kind,width}));
export const cosmeticById = id => COSMETICS.find(item=>item.id===id);
export const validCosmetic = id => id==='' || !!cosmeticById(id);
