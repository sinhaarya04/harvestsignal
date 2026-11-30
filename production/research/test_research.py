import unittest
from datetime import date, timedelta
import numpy as np
from sentinel_ndvi import masked_ndvi
from train_ensemble import features, fit_predict

class ResearchChecks(unittest.TestCase):
    def test_scl_mask_nodata_and_reflectance_offset(self):
        red=np.array([[2000,2000,0,500]]);nir=np.array([[4000,4000,4000,4000]]);scl=np.array([[4,9,4,4]])
        values=masked_ndvi(red,nir,scl,.0001,-.1,.0001,-.1)
        self.assertAlmostEqual(values[0,0],.5);self.assertTrue(np.isnan(values[0,1:]).all())
    def test_predictors_exclude_target_and_future_values(self):
        rows=[dict(day=date(2023,1,1)+timedelta(days=7*i),price=2000+10*np.sin(i*.3)+i*2) for i in range(90)]
        before=features(rows,80);rows[80]['price']=10000;self.assertEqual(before,features(rows,80))
        predictions=fit_predict(rows,80);self.assertTrue(all(np.isfinite(predictions)))
        rows[81]['price']=20000;self.assertEqual(predictions,fit_predict(rows,80))
    def test_environment_features_apply_origin_lags(self):
        rows=[dict(day=date(2023,1,1)+timedelta(days=7*i),price=2000,temperature_c=str(i),rainfall_mm=str(i),ndvi=str(i/100),ndvi_good_pixel_coverage='100',ndvi_composite_end=(date(2023,1,1)+timedelta(days=7*i)).isoformat()) for i in range(20)]
        vector=features(rows,19,True);self.assertEqual(vector[-3],16);self.assertEqual(vector[-1],.13)

if __name__=='__main__':unittest.main()
