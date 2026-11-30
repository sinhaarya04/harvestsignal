// Google Earth Engine Code Editor. Select the registered project before running.
// Replace approximate market centres with confirmed farmer areas before field interpretation.
// Creates an export task. Run it in Tasks after reviewing the preview.
var start = ee.Date('2021-01-01');
var end = ee.Date(new Date().toISOString().slice(0,7)+'-01'); // Completed UTC calendar months only.
var exportedAt = new Date().toISOString();
var areas = [
  {id:'barbigha',lat:25.21839,lon:85.73651,radius:2000,crs:'EPSG:32645'},
  {id:'shekhpura',lat:25.13994,lon:85.84096,radius:2000,crs:'EPSG:32645'}
];
var cropland = ee.ImageCollection('ESA/WorldCover/v200').first().select('Map').eq(40);
// Date.difference('month') uses fractional elapsed time; count calendar months explicitly.
var monthCount=ee.Number(end.get('year')).subtract(start.get('year')).multiply(12).add(ee.Number(end.get('month')).subtract(start.get('month')));
var months = ee.List.sequence(0,monthCount.subtract(1));
function ndvi(image) {
  var scl=image.select('SCL');
  var clear=scl.eq(4).or(scl.eq(5));
  var reflectance=image.select(['B4','B8']).multiply(0.0001);
  var red=reflectance.select('B4'),nir=reflectance.select('B8');
  var valid=clear.and(red.gt(0)).and(nir.gt(0));
  return nir.subtract(red).divide(nir.add(red)).rename('ndvi').updateMask(valid).copyProperties(image,['system:time_start']);
}
var tables=areas.map(function(area){
  var roi=ee.Geometry.Point([area.lon,area.lat]).transform(area.crs,1).buffer(area.radius,1).bounds(1,area.crs);
  var source=ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(roi).filterDate(start,end).map(ndvi);
  var grid=[10,0,0,0,-10,0];
  var crop=cropland.reproject({crs:area.crs,crsTransform:grid});
  var denominator=crop.selfMask().reduceRegion({reducer:ee.Reducer.count(),geometry:roi,crs:area.crs,crsTransform:grid,maxPixels:1e8}).get('Map');
  return ee.FeatureCollection(months.map(function(index){
    var month=start.advance(index,'month'),next=month.advance(1,'month');
    var images=source.filterDate(month,next);
    var blank=ee.Image.constant(0).rename('ndvi').updateMask(ee.Image.constant(0));
    var composite=ee.Image(ee.Algorithms.If(images.size().gt(0),images.median(),blank)).reproject({crs:area.crs,crsTransform:grid}).updateMask(crop);
    var stats=composite.reduceRegion({reducer:ee.Reducer.mean().unweighted().combine({reducer2:ee.Reducer.count(),sharedInputs:true}),geometry:roi,crs:area.crs,crsTransform:grid,maxPixels:1e8});
    var valid=ee.Number(ee.Algorithms.If(stats.get('ndvi_count'),stats.get('ndvi_count'),0));
    var mapped=ee.Number(ee.Algorithms.If(denominator,denominator,0));
    return ee.Feature(null,{schema_version:2,region:area.id,latitude:area.lat,longitude:area.lon,radius_m:area.radius,crs:area.crs,area_status:'approximate_market_centre',sampling:'pixel_centres_unweighted',grid_transform:'10,0,0,0,-10,0',month_start:month.format('YYYY-MM-dd'),month_end:next.advance(-1,'day').format('YYYY-MM-dd'),ndvi:stats.get('ndvi_mean'),valid_pixels:valid,mapped_cropland_pixels:mapped,coverage_percent:ee.Algorithms.If(mapped.gt(0),valid.divide(mapped).multiply(100),0),scene_count:images.size(),resolution_m:10,mask_year:2021,publication_times_known:false,exported_at:exportedAt,dataset:'COPERNICUS/S2_SR_HARMONIZED',mask_dataset:'ESA/WorldCover/v200',source:'https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED'});
  }));
});
var table=ee.FeatureCollection(tables).flatten();
print('HarvestSignal completed monthly rows',table.size());
print('Preview first three months',table.limit(3));
print('Mask: ESA WorldCover 2021 v200 class 40; cropland, not paddy. Dataset citation: https://doi.org/10.5281/zenodo.7254221');
Export.table.toDrive({collection:table,description:'HarvestSignal_Sentinel2_Cropland_Monthly_V2',folder:'HarvestSignal',fileNamePrefix:'HarvestSignal_Sentinel2_Monthly_V2_'+exportedAt.slice(0,10).replace(/-/g,''),fileFormat:'CSV'});
