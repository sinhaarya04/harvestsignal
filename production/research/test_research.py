import unittest
from datetime import date, timedelta
import numpy as np
from sentinel_ndvi import masked_ndvi

class ResearchChecks(unittest.TestCase):
    def test_scl_mask_nodata_and_reflectance_offset(self):
        red=np.array([[2000,2000,0,500]]);nir=np.array([[4000,4000,4000,4000]]);scl=np.array([[4,9,4,4]])
        values=masked_ndvi(red,nir,scl,.0001,-.1,.0001,-.1)
        self.assertAlmostEqual(values[0,0],.5);self.assertTrue(np.isnan(values[0,1:]).all())
if __name__=='__main__':unittest.main()
